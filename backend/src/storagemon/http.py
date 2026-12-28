"""PoliteClient (spec §5): throttled, retrying, denylist-enforcing HTTP client that records fetches.

Behaviour summary for adapter authors:
- ``get``/``post`` return ``httpx.Response`` for 2xx-4xx (except 403); check ``status_code`` or
  call ``ensure_ok(resp)``.
- 403 or ``cf-mitigated: challenge`` (any status) -> ``SourceBlocked`` immediately, no retry.
- Connect errors / 5xx / 429 are retried ``HTTP_MAX_RETRIES`` times (Retry-After honoured, cap
  120 s); when retries are exhausted -> ``SourceError``. Other transport errors (e.g. read
  timeout) -> ``SourceError`` without retry.
- Every URL (including redirect hops) is checked against GLOBAL_DENYLIST + the adapter DENYLIST
  before sending -> ``ForbiddenRequest``. ALLOWLIST exempts a URL from the global list only.
- The User-Agent is always ``HTTP_USER_AGENT``; per-request User-Agent headers are ignored.
- Each received response is appended to ``client.fetches`` as a FetchRecord (retried attempts too).
"""

from __future__ import annotations

import hashlib
import logging
import random
import re
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any

import httpx

from storagemon.adapters.base import FetchRecord, ForbiddenRequest, SourceBlocked, SourceError
from storagemon.config import Settings, get_settings

log = logging.getLogger(__name__)

GLOBAL_DENYLIST: tuple[str, ...] = (
    r"/bestilling",
    r"checkout",
    r"cart",
    r"login",
    r"wp-admin",
    r"admin-ajax",
    r"spaceisavailable",
    r"unReserveUnit",
)
ALLOWED_METHODS = frozenset({"GET", "POST", "HEAD"})
RETRY_AFTER_CAP_S = 120.0
JITTER_MAX_S = 0.5
_RETRYABLE_TRANSPORT_ERRORS = (httpx.ConnectError, httpx.ConnectTimeout, httpx.RemoteProtocolError)


class HostThrottle:
    """Minimum gap between requests to the same host. One shared instance per process by default."""

    def __init__(self) -> None:
        self._last: dict[str, float] = {}
        self._lock = threading.Lock()

    def wait(
        self,
        host: str,
        min_interval_s: float,
        jitter_s: float,
        clock: Callable[[], float],
        sleep: Callable[[float], None],
    ) -> float:
        """Sleep until ``min_interval_s + jitter_s`` has passed since the last request to ``host``."""
        gap = max(0.0, min_interval_s + jitter_s)
        with self._lock:
            last = self._last.get(host)
        # min(): a clock that went backwards never causes a wait longer than one gap.
        delay = 0.0 if last is None else max(0.0, min(gap, last + gap - clock()))
        if delay > 0:
            sleep(delay)
        self.mark(host, clock)
        return delay

    def mark(self, host: str, clock: Callable[[], float]) -> None:
        with self._lock:
            self._last[host] = clock()

    def reset(self) -> None:
        with self._lock:
            self._last.clear()


SHARED_THROTTLE = HostThrottle()


def _compile(patterns: Iterable[str]) -> list[re.Pattern[str]]:
    return [re.compile(p, re.IGNORECASE) for p in patterns]


def parse_retry_after(value: str | None, now: datetime | None = None) -> float | None:
    if not value:
        return None
    value = value.strip()
    try:
        seconds = float(value)
    except ValueError:
        try:
            when = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
        if when.tzinfo is None:
            when = when.replace(tzinfo=UTC)
        seconds = (when - (now or datetime.now(UTC))).total_seconds()
    return max(0.0, min(RETRY_AFTER_CAP_S, seconds))


def ensure_ok(resp: httpx.Response) -> httpx.Response:
    """Raise SourceError unless the response is 2xx."""
    if not resp.is_success:
        raise SourceError(f"HTTP {resp.status_code} for {resp.request.method} {resp.url}")
    return resp


class PoliteClient:
    def __init__(
        self,
        *,
        settings: Settings | None = None,
        denylist: Iterable[str] = (),
        allowlist: Iterable[str] = (),
        transport: httpx.BaseTransport | None = None,
        headers: Mapping[str, str] | None = None,
        user_agent: str | None = None,
        min_interval_s: float | None = None,
        timeout_s: float | None = None,
        max_retries: int | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] | None = None,
        jitter: Callable[[], float] | None = None,
        throttle: HostThrottle | None = None,
    ) -> None:
        s = settings or get_settings()
        self.user_agent = user_agent or s.http_user_agent
        self.min_interval_s = s.http_min_interval_s if min_interval_s is None else min_interval_s
        self.max_retries = s.http_max_retries if max_retries is None else max_retries
        timeout = s.http_timeout_s if timeout_s is None else timeout_s
        self._sleep = sleep
        self._clock = clock or time.monotonic
        self._jitter = jitter or (lambda: random.uniform(0.0, JITTER_MAX_S))
        # A custom clock has its own time base, so it must not share the process-wide throttle.
        self._throttle = throttle or (HostThrottle() if clock is not None else SHARED_THROTTLE)
        self._global_deny = _compile(GLOBAL_DENYLIST)
        self._deny: list[re.Pattern[str]] = []
        self._allow: list[re.Pattern[str]] = []
        self.set_rules(denylist, allowlist)
        self.fetches: list[FetchRecord] = []
        default_headers = {k: v for k, v in (headers or {}).items() if k.lower() != "user-agent"}
        default_headers["User-Agent"] = self.user_agent
        self._client = httpx.Client(
            http1=True,
            http2=False,
            follow_redirects=True,
            timeout=timeout,
            headers=default_headers,
            transport=transport,
            event_hooks={"request": [self._check_request_hook]},
        )

    # -- rules -----------------------------------------------------------------------------
    def set_rules(self, denylist: Iterable[str] = (), allowlist: Iterable[str] = ()) -> None:
        """Replace the adapter-specific deny/allow regex lists (the global denylist always stays)."""
        self._deny = _compile(denylist)
        self._allow = _compile(allowlist)

    def is_allowed(self, url: str) -> bool:
        if any(p.search(url) for p in self._deny):
            return False
        if any(p.search(url) for p in self._global_deny):
            return any(p.search(url) for p in self._allow)
        return True

    def check_url(self, url: str) -> None:
        if not self.is_allowed(url):
            raise ForbiddenRequest(f"denylisted URL not requested: {url}")

    def _check_request_hook(self, request: httpx.Request) -> None:
        self.check_url(str(request.url))

    # -- requests --------------------------------------------------------------------------
    def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> httpx.Response:
        return self.request("POST", url, **kwargs)

    def request(
        self,
        method: str,
        url: str,
        *,
        params: Any = None,
        headers: Mapping[str, str] | None = None,
        data: Any = None,
        json: Any = None,
        content: bytes | str | None = None,
        timeout: float | None = None,
    ) -> httpx.Response:
        method = method.upper()
        if method not in ALLOWED_METHODS:
            raise ForbiddenRequest(f"method {method} not allowed (read-only client)")
        req_headers = {k: v for k, v in (headers or {}).items() if k.lower() != "user-agent"}
        extensions = {"timeout": httpx.Timeout(timeout).as_dict()} if timeout is not None else None
        attempt = 0
        while True:
            request = self._client.build_request(
                method, url, params=params, headers=req_headers, data=data, json=json,
                content=content, extensions=extensions,
            )
            self.check_url(str(request.url))
            host = (request.url.host or "").lower()
            self._throttle.wait(host, self.min_interval_s, self._jitter(), self._clock, self._sleep)
            started = time.perf_counter()
            try:
                response = self._client.send(request)
            except ForbiddenRequest:
                raise
            except _RETRYABLE_TRANSPORT_ERRORS as exc:
                self._throttle.mark(host, self._clock)
                if attempt < self.max_retries:
                    attempt += 1
                    delay = self._backoff(attempt)
                    log.info("%s %s: %s, retry %d in %.1fs", method, request.url, type(exc).__name__, attempt, delay)
                    self._sleep(delay)
                    continue
                raise SourceError(f"{method} {request.url}: {type(exc).__name__}: {exc}") from exc
            except httpx.HTTPError as exc:
                self._throttle.mark(host, self._clock)
                raise SourceError(f"{method} {request.url}: {type(exc).__name__}: {exc}") from exc
            self._throttle.mark(host, self._clock)
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            self._record(response, elapsed_ms)

            if response.status_code == 403 or _is_challenge(response):
                raise SourceBlocked(
                    f"{method} {response.url}: HTTP {response.status_code}"
                    + (" cf-mitigated=challenge" if _is_challenge(response) else "")
                )
            if response.status_code == 429 or response.status_code >= 500:
                if attempt < self.max_retries:
                    attempt += 1
                    delay = parse_retry_after(response.headers.get("retry-after"))
                    if delay is None:
                        delay = self._backoff(attempt)
                    log.info("%s %s: HTTP %d, retry %d in %.1fs", method, response.url, response.status_code, attempt, delay)
                    self._sleep(delay)
                    continue
                raise SourceError(
                    f"{method} {response.url}: HTTP {response.status_code} after {attempt + 1} attempts"
                )
            return response

    @staticmethod
    def _backoff(attempt: int) -> float:
        return min(RETRY_AFTER_CAP_S, 2.0 ** attempt)

    def _record(self, response: httpx.Response, elapsed_ms: int) -> None:
        body = response.content
        self.fetches.append(
            FetchRecord(
                url=str(response.url),
                method=response.request.method,
                status_code=response.status_code,
                elapsed_ms=elapsed_ms,
                content_sha256=hashlib.sha256(body).hexdigest(),
                body=body,
                content_type=response.headers.get("content-type"),
            )
        )

    @property
    def requests_count(self) -> int:
        return len(self.fetches)

    @property
    def bytes_total(self) -> int:
        return sum(len(f.body or b"") for f in self.fetches)

    # -- lifecycle -------------------------------------------------------------------------
    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "PoliteClient":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


def _is_challenge(response: httpx.Response) -> bool:
    return response.headers.get("cf-mitigated", "").strip().lower() == "challenge"
