import json
from datetime import datetime, timedelta

import httpx
from sqlalchemy import select

from storagemon.alerts import (
    FINGERPRINT_MAX,
    AlertAction,
    AlertManager,
    LogNotifier,
    TelegramNotifier,
    format_message,
    make_notifier,
    normalise_fingerprint,
    ping_healthcheck,
)
from storagemon.checks import (
    check_stale,
    consecutive_failures,
    find_stale_sources,
    run_alert_actions,
    stale_threshold,
)
from storagemon.config import Settings
from storagemon.db.models import Alert, ScrapeRun, Source
from storagemon.db.session import session_scope
from storagemon.ingest import FacilityIngestResult, IngestResult

from .conftest import RecordingNotifier

T0 = datetime(2026, 9, 17, 10, 0)  # 12:00 Oslo, not a peak day


def add_run(session_factory, source_key: str, status: str, started_at: datetime, error: str | None = None) -> ScrapeRun:
    with session_scope(session_factory) as s:
        run = ScrapeRun(source_key=source_key, trigger="schedule", started_at=started_at, status=status, error_text=error)
        s.add(run)
    return run


# ---------------------------------------------------------------------------------------------
# run-level decisions
# ---------------------------------------------------------------------------------------------
def test_consecutive_failures(fake_source, session_factory):
    fake_source("src")
    add_run(session_factory, "src", "failed", T0)
    add_run(session_factory, "src", "ok", T0 + timedelta(hours=1))
    add_run(session_factory, "src", "failed", T0 + timedelta(hours=2))
    add_run(session_factory, "src", "blocked", T0 + timedelta(hours=3))
    add_run(session_factory, "src", "running", T0 + timedelta(hours=4))
    with session_factory() as s:
        assert consecutive_failures(s, "src") == 2
        assert consecutive_failures(s, "other") == 0


def test_run_alert_actions_failure_rules(fake_source, session_factory):
    fake_source("src")
    first = add_run(session_factory, "src", "failed", T0, "boom")
    with session_factory() as s:
        assert run_alert_actions(s, first, None) == []
    second = add_run(session_factory, "src", "failed", T0 + timedelta(hours=1), "boom again")
    with session_factory() as s:
        [action] = run_alert_actions(s, second, None)
    assert (action.action, action.fingerprint, action.kind) == ("fire", "run_failed:src", "run_failed")
    assert "2 consecutive" in action.message and "boom again" in action.message


def test_blocked_alerts_immediately(fake_source, session_factory):
    fake_source("src")
    run = add_run(session_factory, "src", "blocked", T0, "blocked: 403")
    with session_factory() as s:
        [action] = run_alert_actions(s, run, None)
    assert action.action == "fire" and action.fingerprint == "run_failed:src"


def test_success_resolves_and_anomalies(fake_source, session_factory):
    fake_source("src")
    run = add_run(session_factory, "src", "anomaly", T0)
    ingest = IngestResult(
        facilities=[
            FacilityIngestResult("f1", facility_id=1, anomaly_reason="0 listings"),
            FacilityIngestResult("f2", facility_id=2, listings_count=3),
            FacilityIngestResult("f3", facility_id=3, anomaly_reason="1 < 3", anomaly_accepted=True),
            FacilityIngestResult("f4", facility_id=4, listings_count=0),  # accepted 0 listings: keep alert open
            FacilityIngestResult("ghost", skipped_reason="unknown facility"),
        ]
    )
    with session_factory() as s:
        actions = run_alert_actions(s, run, ingest)
    assert [(a.action, a.fingerprint) for a in actions] == [
        ("resolve", "run_failed:src"),
        ("resolve", "missing_facility:f1"),
        ("fire", "anomaly:f1"),
        ("resolve", "missing_facility:f2"),
        ("resolve", "anomaly:f2"),
        ("resolve", "missing_facility:f3"),
        ("fire", "anomaly:f3"),
        ("resolve", "missing_facility:f4"),
    ]
    assert "accepted as real" in actions[6].message


# ---------------------------------------------------------------------------------------------
# AlertManager
# ---------------------------------------------------------------------------------------------
def test_alert_cooldown_dedupe_and_recovery(session_factory, notifier, settings):
    mgr = AlertManager(session_factory, notifier=notifier, settings=settings)
    assert mgr.fire("run_failed:src", "run_failed", "first <b>", now=T0) is True
    assert mgr.fire("run_failed:src", "run_failed", "second", now=T0 + timedelta(minutes=60)) is False
    assert mgr.fire("run_failed:src", "run_failed", "third", now=T0 + timedelta(minutes=181)) is True
    assert len(notifier.messages) == 2
    assert "first &lt;b&gt;" in notifier.messages[0]
    assert "(repeated 3x)" in notifier.messages[1]
    with session_factory() as s:
        alert = s.scalar(select(Alert))
        assert (alert.count, alert.message, alert.last_sent_at) == (3, "third", T0 + timedelta(minutes=181))

    assert mgr.resolve("run_failed:src", "source src ok again", now=T0 + timedelta(hours=4)) is True
    assert "RECOVERED run_failed" in notifier.messages[-1]
    assert mgr.resolve("run_failed:src", now=T0 + timedelta(hours=5)) is False
    assert len(notifier.messages) == 3

    # re-opened after resolution: counter restarts; the cooldown still counts from the last delivery (T0+181m)
    assert mgr.fire("run_failed:src", "run_failed", "again", now=T0 + timedelta(hours=5)) is False
    with session_factory() as s:
        alert = s.scalar(select(Alert))
        assert alert.count == 1 and alert.resolved_at is None and alert.first_at == T0 + timedelta(hours=5)
    assert mgr.fire("run_failed:src", "run_failed", "still", now=T0 + timedelta(minutes=361)) is True
    assert len(notifier.messages) == 4 and "(repeated 2x)" in notifier.messages[-1]


def test_undelivered_alert_is_retried_and_not_announced_as_recovered(session_factory, settings):
    failing = RecordingNotifier(result=False)
    mgr = AlertManager(session_factory, notifier=failing, settings=settings)
    assert mgr.fire("stale:x", "stale", "m", now=T0) is False
    assert mgr.fire("stale:x", "stale", "m", now=T0 + timedelta(minutes=1)) is False  # delivery paused
    assert mgr.fire("stale:x", "stale", "m", now=T0 + timedelta(minutes=10)) is False  # retried (no cooldown)
    assert len(failing.messages) == 2
    assert mgr.resolve("stale:x", now=T0 + timedelta(minutes=30)) is True
    assert len(failing.messages) == 2


def test_resolve_unknown_is_noop_and_apply(session_factory, notifier, settings):
    mgr = AlertManager(session_factory, notifier=notifier, settings=settings)
    assert mgr.resolve("nothing", now=T0) is False
    mgr.apply([AlertAction("fire", "anomaly:f", "anomaly", "x"), AlertAction("resolve", "anomaly:f", "anomaly", "ok")], T0)
    assert len(notifier.messages) == 2 and "RECOVERED" in notifier.messages[1]


def test_notifier_exception_never_propagates(session_factory, settings):
    class Exploding:
        def send(self, text):
            raise RuntimeError("nope")

    mgr = AlertManager(session_factory, notifier=Exploding(), settings=settings)
    assert mgr.fire("x", "k", "m", now=T0) is False


def test_fingerprint_normalisation():
    long = "anomaly:" + "x" * 300
    fp = normalise_fingerprint(long)
    assert len(fp) == FINGERPRINT_MAX and fp != normalise_fingerprint(long + "y")
    assert normalise_fingerprint("short") == "short"


def test_format_message_escapes_html():
    assert format_message("stale", "a < b & c") == "<b>[storagemon] stale</b>\na &lt; b &amp; c"


# ---------------------------------------------------------------------------------------------
# Telegram + healthcheck
# ---------------------------------------------------------------------------------------------
def test_telegram_send_payload():
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"ok": True})

    tg = TelegramNotifier("123:SECRET", "-100200", transport=httpx.MockTransport(handler), sleep=lambda s: None)
    assert tg.send("<b>hi</b>") is True
    [req] = seen
    assert req.url == "https://api.telegram.org/bot123:SECRET/sendMessage"
    body = json.loads(req.content)
    assert body == {"chat_id": "-100200", "text": "<b>hi</b>", "parse_mode": "HTML", "disable_web_page_preview": True}


def test_telegram_retries_with_backoff_then_gives_up(caplog):
    calls, sleeps = [], []

    def handler(request):
        calls.append(1)
        return httpx.Response(502)

    tg = TelegramNotifier("123:SECRET", "1", transport=httpx.MockTransport(handler), sleep=sleeps.append)
    assert tg.send("x") is False
    assert len(calls) == 3 and sleeps == [1.0, 2.0]
    assert "SECRET" not in caplog.text


def test_telegram_429_retry_after_and_transport_errors():
    responses = iter([httpx.Response(429, json={"ok": False, "parameters": {"retry_after": 5}}), httpx.Response(200)])
    sleeps = []
    tg = TelegramNotifier("t", "1", transport=httpx.MockTransport(lambda r: next(responses)), sleep=sleeps.append)
    assert tg.send("x") is True and sleeps == [5.0]

    def boom(request):
        raise httpx.ConnectError("down", request=request)

    tg2 = TelegramNotifier("t", "1", transport=httpx.MockTransport(boom), sleep=lambda s: None)
    assert tg2.send("x") is False


def test_telegram_client_error_not_retried():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(400, json={"ok": False})

    assert TelegramNotifier("t", "1", transport=httpx.MockTransport(handler), sleep=lambda s: None).send("x") is False
    assert len(calls) == 1


def test_make_notifier():
    assert isinstance(make_notifier(Settings(_env_file=None)), LogNotifier)
    tg = make_notifier(Settings(_env_file=None, telegram_bot_token="1:a", telegram_chat_id="5"))
    assert isinstance(tg, TelegramNotifier)
    assert isinstance(make_notifier(Settings(_env_file=None, telegram_bot_token="1:a")), LogNotifier)


def test_ping_healthcheck(settings):
    assert ping_healthcheck(settings=settings) is False  # empty URL => skipped
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx.Response(200)

    assert ping_healthcheck("https://hc.example/ping/abc", transport=httpx.MockTransport(handler)) is True
    assert seen == ["https://hc.example/ping/abc"]
    assert ping_healthcheck("https://hc.example/x", transport=httpx.MockTransport(lambda r: httpx.Response(500))) is False

    def boom(request):
        raise httpx.ConnectError("down", request=request)

    assert ping_healthcheck("https://hc.example/x", transport=httpx.MockTransport(boom)) is False


# ---------------------------------------------------------------------------------------------
# staleness
# ---------------------------------------------------------------------------------------------
def test_stale_threshold_includes_quiet_hours_and_peak():
    src = Source(key="s", adapter="fake", base_interval_min=180, peak_interval_min=60, quiet_start_hour=23, quiet_end_hour=6)
    assert stale_threshold(src, T0) == timedelta(hours=9 + 7)
    assert stale_threshold(src, datetime(2026, 9, 29, 10, 0)) == timedelta(hours=6 + 7)
    slow = Source(key="w", adapter="fake", base_interval_min=10080, peak_interval_min=10080)
    assert stale_threshold(slow, T0) == timedelta(minutes=3 * 10080)


def test_find_stale_sources(fake_source, session_factory):
    fake_source("fresh", facilities=["f1"], base_interval_min=60, peak_interval_min=60)
    fake_source("stale", facilities=["f2"], base_interval_min=60, peak_interval_min=60, quiet_start_hour=23, quiet_end_hour=6)
    fake_source("never", facilities=["f3"])
    fake_source("failing", facilities=["f4"], base_interval_min=60, peak_interval_min=60)
    fake_source("disabled", facilities=["f5"], enabled=False)
    add_run(session_factory, "fresh", "ok", T0 - timedelta(hours=5))
    add_run(session_factory, "stale", "partial", T0 - timedelta(hours=14))
    add_run(session_factory, "stale", "failed", T0 - timedelta(hours=1))
    add_run(session_factory, "failing", "failed", T0 - timedelta(hours=7))
    add_run(session_factory, "disabled", "ok", T0 - timedelta(days=30))
    with session_factory() as s:
        stale, fresh = find_stale_sources(s, T0)
    assert [x.source_key for x in stale] == ["failing", "stale"]
    assert fresh == ["fresh"]
    assert stale[1].last_ok_at == T0 - timedelta(hours=14) and stale[0].last_ok_at is None


def test_check_stale_fires_and_resolves(fake_source, session_factory, notifier, settings):
    fake_source("src", base_interval_min=60, peak_interval_min=60)
    add_run(session_factory, "src", "ok", T0 - timedelta(hours=7))
    stale = check_stale(session_factory, T0, notifier=notifier, settings=settings)
    assert [s.source_key for s in stale] == ["src"]
    assert "stale" in notifier.messages[0] and "src" in notifier.messages[0]
    add_run(session_factory, "src", "ok", T0)
    assert check_stale(session_factory, T0 + timedelta(minutes=5), notifier=notifier, settings=settings) == []
    assert "RECOVERED stale" in notifier.messages[-1]
    with session_factory() as s:
        assert s.scalar(select(Alert).where(Alert.fingerprint == "stale:src")).resolved_at is not None


# ---------------------------------------------------------------------------------------------
# review regressions
# ---------------------------------------------------------------------------------------------
def test_flapping_alert_respects_cooldown_on_reopen(session_factory, notifier, settings):
    """F5 / ALERT-COOLDOWN-REOPEN: re-opening a resolved fingerprint must not bypass ALERT_COOLDOWN_MIN."""
    mgr = AlertManager(session_factory, notifier=notifier, settings=settings)
    minutes = lambda m: T0 + timedelta(minutes=m)  # noqa: E731
    assert mgr.fire("run_failed:s", "run_failed", "blocked", now=minutes(0)) is True
    assert mgr.resolve("run_failed:s", "ok", now=minutes(60)) is True
    assert mgr.fire("run_failed:s", "run_failed", "blocked", now=minutes(120)) is False  # within cooldown
    assert mgr.resolve("run_failed:s", "ok", now=minutes(150)) is True  # silent: the re-open was not announced
    assert mgr.fire("run_failed:s", "run_failed", "blocked", now=minutes(170)) is False
    assert mgr.fire("run_failed:s", "run_failed", "blocked still", now=minutes(180)) is True  # cooldown over
    assert mgr.resolve("run_failed:s", "ok", now=minutes(240)) is True
    assert [m.split("</b>")[0] for m in notifier.messages] == [
        "<b>[storagemon] run_failed",
        "<b>[storagemon] RECOVERED run_failed",
        "<b>[storagemon] run_failed",
        "<b>[storagemon] RECOVERED run_failed",
    ]


def test_failed_delivery_pauses_further_attempts(session_factory, settings):
    """F7: while Telegram is unreachable, undelivered alerts must not be re-sent on every cycle."""
    failing = RecordingNotifier(result=False)
    mgr = AlertManager(session_factory, notifier=failing, settings=settings)
    assert mgr.fire("stale:a", "stale", "m", now=T0) is False
    assert mgr.fire("stale:a", "stale", "m", now=T0 + timedelta(minutes=1)) is False
    assert mgr.fire("stale:b", "stale", "m", now=T0 + timedelta(minutes=2)) is False
    assert len(failing.messages) == 1
    failing.result = True
    assert mgr.fire("stale:b", "stale", "m", now=T0 + timedelta(minutes=10)) is True
    assert mgr.fire("stale:a", "stale", "m", now=T0 + timedelta(minutes=11)) is True
    assert len(failing.messages) == 3
