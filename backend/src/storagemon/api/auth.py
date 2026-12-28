"""API authentication: HTTP Basic OR the dashboard session cookie (backend spec §11, dashboard spec §5.1).

Auth is enabled when ``API_BASIC_USER`` or ``API_BASIC_PASSWORD`` is non-empty (fail closed if only
one is set); both empty disables it (dev only). The Basic header is parsed here rather than with
``fastapi.security.HTTPBasic`` so that a malformed header is ignored while auth is disabled and
non-ASCII (UTF-8) credentials work. Username and password are both compared with
``secrets.compare_digest``.

Session cookie ``storagemon_session`` (set by ``POST /api/auth/login``): ``<payload>.<signature>``,
both base64url without padding. payload = compact JSON ``{"v": 1, "u": username, "iat": epoch,
"exp": epoch}``; signature = HMAC-SHA256 of the payload text under a key derived from
``SESSION_SECRET`` *and* the configured credentials, so changing ``SESSION_SECRET``,
``API_BASIC_USER`` or ``API_BASIC_PASSWORD`` invalidates every issued session. An empty
``SESSION_SECRET`` uses a random per-process secret (a warning is logged once).

``Secure``: taken from ``SESSION_COOKIE_SECURE`` when it is set; otherwise on whenever auth is
configured (``API_BASIC_*``, i.e. production, which is always behind https), and in dev derived from
the request transport (``request_is_https``). It must not be inferred per request in production:
browsers send no ``Origin`` on a same-origin GET and Apache's mod_proxy_http sends no
``X-Forwarded-Proto``, so the sliding renewal on ``GET /api/auth/me`` would silently re-issue the
cookie without ``Secure``.

401 challenge: ``WWW-Authenticate: Basic`` is sent when the request carried an ``Authorization``
header or does not look like a browser request. Browser requests (any ``Sec-Fetch-*``, ``Origin`` or
``X-Requested-With`` header, or a ``storagemon_session`` cookie) get a plain JSON 401, so the
native browser login dialog never appears for the dashboard while curl/scripts keep the standard
Basic challenge.

Brute-force protection (``LoginLimiter``, in memory, per process): failed credential checks (login
form and Basic headers alike, so Basic cannot be used to bypass the login throttle) are counted per
client IP over a 15 min window. From the 5th failure on, the IP is locked for
``1 min * 2 ** (failures - 5)`` (max 15 min) after its last failure; while locked, credential checks
answer 429 with ``Retry-After`` without looking at the credentials. A success clears the IP. Valid
session cookies are never throttled. The client IP is ``request.client.host``, or, when that is a
loopback proxy (Apache on 127.0.0.1), the right-most ``X-Forwarded-For`` hop that is not loopback,
i.e. the address our own proxy recorded (left-most entries are client-supplied and spoofable).
uvicorn's default proxy-headers handling (trusting 127.0.0.1) already rewrites ``client.host`` the
same way, so both paths agree.

CSRF: cookie-authenticated unsafe requests (POST/PUT/PATCH/DELETE) with ``Sec-Fetch-Site:
cross-site`` or ``same-site`` are refused (403) on top of ``SameSite=Lax``.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import math
import secrets
import threading
from collections import OrderedDict, deque
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, Response, status

from storagemon.api.deps import AppSettings, Now
from storagemon.config import Settings

log = logging.getLogger(__name__)

REALM = "storagemon"
SESSION_COOKIE = "storagemon_session"
SESSION_TOKEN_VERSION = 1
SESSION_TOKEN_MAX_LEN = 4096
BROWSER_HINT_HEADERS = ("sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest", "origin", "x-requested-with")
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost"})
UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
CROSS_SITE_FETCH = frozenset({"cross-site", "same-site"})

_ephemeral_secret: bytes | None = None
_secret_lock = threading.Lock()


# --- credentials ---------------------------------------------------------------------------------
def auth_enabled(settings: Settings) -> bool:
    return bool(settings.api_basic_user or settings.api_basic_password)


def _parse_basic(header: str | None) -> tuple[str, str] | None:
    if not header:
        return None
    scheme, _, param = header.partition(" ")
    if scheme.lower() != "basic" or not param.strip():
        return None
    try:
        decoded = base64.b64decode(param.strip(), validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError):
        return None
    username, sep, password = decoded.partition(":")
    return (username, password) if sep else None


def credentials_match(settings: Settings, username: str, password: str) -> bool:
    user_ok = secrets.compare_digest(username.encode("utf-8"), settings.api_basic_user.encode("utf-8"))
    password_ok = secrets.compare_digest(password.encode("utf-8"), settings.api_basic_password.encode("utf-8"))
    return user_ok and password_ok


# --- session tokens ------------------------------------------------------------------------------
def session_secret(settings: Settings) -> bytes:
    """``SESSION_SECRET`` bytes, or a random per-process secret (logged once) when it is empty."""
    if settings.session_secret:
        return settings.session_secret.encode("utf-8")
    global _ephemeral_secret
    with _secret_lock:
        if _ephemeral_secret is None:
            _ephemeral_secret = secrets.token_bytes(32)
            log.warning(
                "SESSION_SECRET is empty: using a random per-process secret, dashboard sessions end when "
                "the process restarts. Set SESSION_SECRET in production (openssl rand -hex 32)."
            )
        return _ephemeral_secret


def _signing_key(settings: Settings) -> bytes:
    material = b"\0".join(
        (b"storagemon-session-v1", settings.api_basic_user.encode("utf-8"), settings.api_basic_password.encode("utf-8"))
    )
    return hmac.new(session_secret(settings), material, hashlib.sha256).digest()


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def to_epoch(now: datetime) -> int:
    """Naive-UTC (or aware) datetime -> whole epoch seconds."""
    aware = now if now.tzinfo is not None else now.replace(tzinfo=UTC)
    return int(aware.timestamp())


def session_max_age_s(settings: Settings) -> int:
    return max(1, settings.session_max_age_days) * 86400


@dataclass(frozen=True)
class SessionInfo:
    username: str
    issued_at: int
    expires_at: int


def issue_session_token(settings: Settings, username: str, now: datetime) -> str:
    issued = to_epoch(now)
    body = {"v": SESSION_TOKEN_VERSION, "u": username, "iat": issued, "exp": issued + session_max_age_s(settings)}
    payload = _b64encode(json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    signature = _b64encode(hmac.new(_signing_key(settings), payload.encode("ascii"), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def verify_session_token(settings: Settings, token: str | None, now: datetime) -> SessionInfo | None:
    """The session in ``token`` if it is authentic, unexpired and for the configured user, else None."""
    if not token or len(token) > SESSION_TOKEN_MAX_LEN:
        return None
    payload, sep, signature = token.partition(".")
    if not sep or not payload or not signature:
        return None
    try:
        payload_bytes = payload.encode("ascii")
    except UnicodeEncodeError:
        return None
    expected = _b64encode(hmac.new(_signing_key(settings), payload_bytes, hashlib.sha256).digest())
    if not hmac.compare_digest(signature.encode("utf-8"), expected.encode("ascii")):
        return None
    try:
        data = json.loads(_b64decode(payload))
    except (binascii.Error, ValueError, UnicodeDecodeError):
        return None
    if not isinstance(data, dict) or data.get("v") != SESSION_TOKEN_VERSION:
        return None
    username, issued, expires = data.get("u"), data.get("iat"), data.get("exp")
    if not isinstance(username, str) or type(issued) is not int or type(expires) is not int:
        return None
    if expires <= to_epoch(now):
        return None
    if not secrets.compare_digest(username.encode("utf-8"), settings.api_basic_user.encode("utf-8")):
        return None
    return SessionInfo(username=username, issued_at=issued, expires_at=expires)


def request_is_https(request: Request) -> bool:
    """https scheme, ``X-Forwarded-Proto: https`` (proxy) or an https ``Origin`` (browser POST)."""
    if request.url.scheme == "https":
        return True
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return proto == "https" or request.headers.get("origin", "").lower().startswith("https://")


def cookie_secure(settings: Settings, request: Request) -> bool:
    """Whether to mark the session cookie ``Secure``; see the ``Secure`` note in the module docstring.

    Never sniffed per request in production: the login POST carries an ``Origin`` but the sliding
    renewal runs on a same-origin GET (no ``Origin``, and mod_proxy_http sends no
    ``X-Forwarded-Proto``), which used to re-issue the cookie without ``Secure`` around day 15.
    """
    if settings.session_cookie_secure is not None:
        return settings.session_cookie_secure
    return auth_enabled(settings) or request_is_https(request)


def set_session_cookie(response: Response, request: Request, token: str, settings: Settings) -> None:
    max_age = session_max_age_s(settings)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=max_age,
        expires=max_age,
        path="/",
        secure=cookie_secure(settings, request),
        httponly=True,
        samesite="lax",
    )


def clear_session_cookie(response: Response, request: Request, settings: Settings) -> None:
    response.delete_cookie(
        SESSION_COOKIE, path="/", secure=cookie_secure(settings, request), httponly=True, samesite="lax"
    )


# --- brute-force protection ----------------------------------------------------------------------
def client_ip(request: Request) -> str:
    host = request.client.host if request.client else ""
    if host in LOOPBACK_HOSTS:
        forwarded = request.headers.get("x-forwarded-for", "")
        for hop in reversed([part.strip() for part in forwarded.split(",")]):
            if hop and hop not in LOOPBACK_HOSTS:
                return hop[:64]
    return host or "unknown"


class LoginLimiter:
    """Per-client failed-credential throttle; see the module docstring for the policy. Thread-safe."""

    def __init__(
        self,
        *,
        max_failures: int = 5,
        window: timedelta = timedelta(minutes=15),
        base_lockout: timedelta = timedelta(minutes=1),
        max_lockout: timedelta = timedelta(minutes=15),
        max_clients: int = 10_000,
    ) -> None:
        self.max_failures = max_failures
        self.window = window
        self.base_lockout = base_lockout
        self.max_lockout = max_lockout
        self.max_clients = max_clients
        self._failures: OrderedDict[str, deque[datetime]] = OrderedDict()
        self._lock = threading.Lock()

    def _recent(self, key: str, now: datetime) -> deque[datetime] | None:
        failures = self._failures.get(key)
        if failures is None:
            return None
        while failures and now - failures[0] >= self.window:
            failures.popleft()
        if not failures:
            del self._failures[key]
            return None
        return failures

    def retry_after_s(self, key: str, now: datetime) -> int:
        """Seconds until ``key`` may try again (0 = allowed now)."""
        with self._lock:
            failures = self._recent(key, now)
            if failures is None or len(failures) < self.max_failures:
                return 0
            lockout = min(self.base_lockout * 2 ** (len(failures) - self.max_failures), self.max_lockout)
            remaining = (failures[-1] + lockout - now).total_seconds()
            return max(0, math.ceil(remaining))

    def record_failure(self, key: str, now: datetime) -> None:
        with self._lock:
            failures = self._recent(key, now)
            if failures is None:
                failures = self._failures[key] = deque()
            failures.append(now)
            while len(failures) > self.max_failures * 4:  # enough to reach the max lockout; bounds memory
                failures.popleft()
            self._failures.move_to_end(key)
            while len(self._failures) > self.max_clients:
                self._failures.popitem(last=False)

    def reset(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)


def login_limiter(request: Request) -> LoginLimiter:
    limiter = getattr(request.app.state, "login_limiter", None)
    if limiter is None:
        limiter = request.app.state.login_limiter = LoginLimiter()
    return limiter


def too_many_attempts(retry_after_s: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="too many failed login attempts, try again later",
        headers={"Retry-After": str(retry_after_s)},
    )


def check_credentials_throttled(request: Request, settings: Settings, username: str, password: str, now: datetime) -> bool:
    """Compare credentials under the limiter: 429 while locked, else True/False (failures recorded)."""
    limiter = login_limiter(request)
    ip = client_ip(request)
    wait = limiter.retry_after_s(ip, now)
    if wait:
        raise too_many_attempts(wait)
    if credentials_match(settings, username, password):
        limiter.reset(ip)
        return True
    limiter.record_failure(ip, now)
    log.warning("authentication failed for user %r from %s", username[:64], ip)
    return False


# --- dependency ----------------------------------------------------------------------------------
def is_browser_request(request: Request) -> bool:
    return SESSION_COOKIE in request.cookies or any(name in request.headers for name in BROWSER_HINT_HEADERS)


def _unauthorized(request: Request) -> HTTPException:
    challenge = "authorization" in request.headers or not is_browser_request(request)
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="authentication required",
        headers={"WWW-Authenticate": f'Basic realm="{REALM}", charset="UTF-8"'} if challenge else None,
    )


def authenticate(request: Request, settings: Settings, now: datetime) -> str | None:
    """Username from a valid session cookie or Basic header; None when auth is disabled; else 401/403/429."""
    if not auth_enabled(settings):
        return None
    session = verify_session_token(settings, request.cookies.get(SESSION_COOKIE), now)
    if session is not None:
        if request.method in UNSAFE_METHODS and request.headers.get("sec-fetch-site") in CROSS_SITE_FETCH:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "cross-site request refused")
        return session.username
    credentials = _parse_basic(request.headers.get("Authorization"))
    if credentials is not None and check_credentials_throttled(request, settings, *credentials, now):
        return credentials[0]
    raise _unauthorized(request)


def require_basic_auth(request: Request, settings: AppSettings, now: Now) -> str | None:
    """Dependency for protected routes: Basic header OR session cookie (name kept for compatibility)."""
    return authenticate(request, settings, now)
