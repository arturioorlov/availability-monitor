"""Technical alerts: Telegram delivery, dedupe/cooldown via the ``alerts`` table, healthcheck ping.

- ``fire``: send when the fingerprint was never delivered or its last delivery is at least
  ``ALERT_COOLDOWN_MIN`` ago. This also applies to a re-opened (previously resolved) fingerprint,
  so a flapping source cannot send an alert + RECOVERED pair on every run (spec §3). Open
  fingerprint -> count++; re-open -> new episode (``first_at``, count 1), ``last_sent_at`` kept.
- ``resolve``: open fingerprint -> ``resolved_at`` set; one "RECOVERED" message only when the
  current episode was delivered (``last_sent_at >= first_at``); otherwise no-op.
- A failed delivery pauses all sends for ``DELIVERY_RETRY_AFTER`` (``app_kv['alert_delivery_failed']``):
  undelivered alerts are retried after the pause instead of on every scheduler cycle, where each
  attempt against an unreachable Telegram blocks the loop for up to ~50 s. RECOVERED messages due
  during a pause are dropped.
- No ``TELEGRAM_BOT_TOKEN``/``TELEGRAM_CHAT_ID`` -> messages are only logged.
- Nothing here raises to the caller; the bot token is never logged (``cli`` keeps httpx's
  request log, which prints the URL, at WARNING).
"""

from __future__ import annotations

import hashlib
import html
import logging
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal, Protocol

import httpx
from sqlalchemy import select

from storagemon.config import Settings, get_settings
from storagemon.db.models import Alert, AppKV
from storagemon.db.session import SessionFactory, session_scope
from storagemon.timeutil import now_utc

log = logging.getLogger(__name__)

FINGERPRINT_MAX = 128
TELEGRAM_API = "https://api.telegram.org"
TELEGRAM_TEXT_MAX = 4000
DELIVERY_PAUSE_KEY = "alert_delivery_failed"  # app_kv; updated_at = time of the last failed send
DELIVERY_RETRY_AFTER = timedelta(minutes=10)


@dataclass
class AlertAction:
    action: Literal["fire", "resolve"]
    fingerprint: str
    kind: str
    message: str


class Notifier(Protocol):
    def send(self, text: str) -> bool: ...


class LogNotifier:
    """Used when Telegram is not configured: alerts are only logged."""

    def send(self, text: str) -> bool:
        log.warning("ALERT (telegram not configured): %s", text)
        return True


class TelegramNotifier:
    def __init__(
        self,
        token: str,
        chat_id: str,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        timeout_s: float = 15.0,
        max_attempts: int = 3,
    ) -> None:
        self._token = token
        self.chat_id = chat_id
        self._transport = transport
        self._sleep = sleep
        self._timeout_s = timeout_s
        self.max_attempts = max_attempts

    def send(self, text: str) -> bool:
        url = f"{TELEGRAM_API}/bot{self._token}/sendMessage"
        payload = {
            "chat_id": self.chat_id,
            "text": text[:TELEGRAM_TEXT_MAX],
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
        for attempt in range(1, self.max_attempts + 1):
            delay = float(2 ** (attempt - 1))
            try:
                with httpx.Client(transport=self._transport, timeout=self._timeout_s) as client:
                    resp = client.post(url, json=payload)
                if resp.is_success:
                    return True
                if resp.status_code == 429:
                    try:
                        delay = float(resp.json().get("parameters", {}).get("retry_after", delay))
                    except (ValueError, AttributeError):
                        pass
                log.warning("telegram sendMessage HTTP %d (attempt %d/%d)", resp.status_code, attempt, self.max_attempts)
                if 400 <= resp.status_code < 500 and resp.status_code != 429:
                    return False
            except Exception as exc:  # noqa: BLE001 - never crash the caller; do not log URL (token)
                log.warning("telegram sendMessage failed: %s (attempt %d/%d)", type(exc).__name__, attempt, self.max_attempts)
            if attempt < self.max_attempts:
                self._sleep(min(delay, 60.0))
        return False


def make_notifier(settings: Settings | None = None, transport: httpx.BaseTransport | None = None) -> Notifier:
    s = settings or get_settings()
    if s.telegram_bot_token and s.telegram_chat_id:
        return TelegramNotifier(s.telegram_bot_token, s.telegram_chat_id, transport=transport)
    return LogNotifier()


def normalise_fingerprint(fingerprint: str) -> str:
    if len(fingerprint) <= FINGERPRINT_MAX:
        return fingerprint
    digest = hashlib.sha256(fingerprint.encode()).hexdigest()[:16]
    return f"{fingerprint[: FINGERPRINT_MAX - 17]}#{digest}"


def format_message(kind: str, message: str, *, recovered: bool = False, count: int | None = None) -> str:
    title = f"[storagemon] {'RECOVERED ' if recovered else ''}{kind}"
    suffix = f"\n(repeated {count}x)" if count and count > 1 else ""
    return f"<b>{html.escape(title)}</b>\n{html.escape(message)}{suffix}"


class AlertManager:
    def __init__(
        self,
        session_factory: SessionFactory,
        *,
        notifier: Notifier | None = None,
        settings: Settings | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._settings = settings or get_settings()
        self.notifier = notifier if notifier is not None else make_notifier(self._settings)

    def _send(self, text: str) -> bool:
        try:
            return bool(self.notifier.send(text))
        except Exception:  # noqa: BLE001
            log.exception("notifier failed")
            return False

    def _delivery_paused(self, now: datetime, fingerprint: str) -> bool:
        with self._session_factory() as session:
            row = session.get(AppKV, DELIVERY_PAUSE_KEY)
            failed_at = row.updated_at if row is not None else None
        if failed_at is None or not timedelta(0) <= now - failed_at < DELIVERY_RETRY_AFTER:
            return False
        log.info("alert %s not sent: delivery paused after a failed send at %s", fingerprint, failed_at)
        return True

    def _pause_delivery(self, now: datetime) -> None:
        with session_scope(self._session_factory) as session:
            row = session.get(AppKV, DELIVERY_PAUSE_KEY)
            if row is None:
                session.add(AppKV(key=DELIVERY_PAUSE_KEY, value={"failed_at": now.isoformat()}, updated_at=now))
            else:
                row.value = {"failed_at": now.isoformat()}
                row.updated_at = now

    def fire(self, fingerprint: str, kind: str, message: str, now: datetime | None = None) -> bool:
        """Record an alert occurrence; returns True if a notification was delivered now."""
        now = now or now_utc()
        fingerprint = normalise_fingerprint(fingerprint)
        cooldown = timedelta(minutes=self._settings.alert_cooldown_min)
        try:
            with session_scope(self._session_factory) as session:
                alert = session.scalar(select(Alert).where(Alert.fingerprint == fingerprint))
                if alert is None:
                    alert = Alert(fingerprint=fingerprint, kind=kind, message=message, first_at=now, last_at=now, count=1)
                    session.add(alert)
                    should_send = True
                else:
                    if alert.resolved_at is not None:  # re-opened: new episode, last_sent_at kept for the cooldown
                        alert.first_at = now
                        alert.count = 1
                        alert.resolved_at = None
                    else:
                        alert.count += 1
                    should_send = alert.last_sent_at is None or now - alert.last_sent_at >= cooldown
                alert.kind = kind
                alert.message = message
                alert.last_at = now
                count = alert.count
            if not should_send or self._delivery_paused(now, fingerprint):
                return False
            # Deliver outside the DB transaction (Telegram retries may take a while).
            if not self._send(format_message(kind, message, count=count)):
                self._pause_delivery(now)
                return False
            with session_scope(self._session_factory) as session:
                alert = session.scalar(select(Alert).where(Alert.fingerprint == fingerprint))
                if alert is not None:
                    alert.last_sent_at = now
            return True
        except Exception:  # noqa: BLE001
            log.exception("failed to record alert %s", fingerprint)
            return False

    def resolve(self, fingerprint: str, message: str | None = None, now: datetime | None = None) -> bool:
        """Close an open alert and send one recovery message; returns True if one was open."""
        now = now or now_utc()
        fingerprint = normalise_fingerprint(fingerprint)
        try:
            with session_scope(self._session_factory) as session:
                alert = session.scalar(select(Alert).where(Alert.fingerprint == fingerprint))
                if alert is None or alert.resolved_at is not None:
                    return False
                alert.resolved_at = now
                # Announced episode: delivered at or after it (re-)opened.
                kind = alert.kind
                was_notified = alert.last_sent_at is not None and alert.last_sent_at >= alert.first_at
            # Only announce recovery for alerts whose current episode was actually delivered.
            if was_notified and not self._delivery_paused(now, fingerprint):
                if not self._send(format_message(kind, message or f"{fingerprint} recovered", recovered=True)):
                    self._pause_delivery(now)
            return True
        except Exception:  # noqa: BLE001
            log.exception("failed to resolve alert %s", fingerprint)
            return False

    def apply(self, actions: Iterable[AlertAction], now: datetime | None = None) -> None:
        for action in actions:
            if action.action == "fire":
                self.fire(action.fingerprint, action.kind, action.message, now)
            else:
                self.resolve(action.fingerprint, action.message, now)


def ping_healthcheck(
    url: str | None = None,
    *,
    settings: Settings | None = None,
    transport: httpx.BaseTransport | None = None,
    timeout_s: float = 10.0,
) -> bool:
    """GET the healthcheck URL (settings.healthcheck_ping_url by default). Empty URL -> skipped (False)."""
    url = url if url is not None else (settings or get_settings()).healthcheck_ping_url
    if not url:
        return False
    try:
        with httpx.Client(transport=transport, timeout=timeout_s, follow_redirects=True) as client:
            resp = client.get(url)
        if not resp.is_success:
            log.warning("healthcheck ping HTTP %d", resp.status_code)
        return resp.is_success
    except Exception as exc:  # noqa: BLE001
        log.warning("healthcheck ping failed: %s", type(exc).__name__)
        return False
