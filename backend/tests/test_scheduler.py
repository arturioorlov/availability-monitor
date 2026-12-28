import importlib
import signal
import sys
import threading
import time
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from storagemon.config import get_settings
from storagemon.db.models import Alert, AppKV, ScrapeRun, Source
from storagemon.db.session import session_scope

from .conftest import FakeClock, RecordingNotifier

T0 = datetime(2026, 9, 17, 10, 0)  # 12:00 Oslo, not a peak day
LOCK_KEY, HEARTBEAT_KEY, RUN_REQUESTS_KEY = "scheduler_lock", "scheduler_heartbeat", "run_requests"
LISTING = {"external_id": "u1", "category": "container", "available": True, "price_nok": 1000}


@pytest.fixture
def sched():
    """``storagemon.scheduler``, imported per test and un-imported afterwards.

    tests/test_cli.py replaces sys.modules["storagemon.scheduler"] with a fake, but
    ``import storagemon.scheduler as m`` (cli.py check-stale) prefers the package attribute, so a
    module-level import here (done at collection time) would leak the real module into that test.
    """
    import storagemon

    was_loaded = "storagemon.scheduler" in sys.modules
    module = importlib.import_module("storagemon.scheduler")
    yield module
    if not was_loaded:
        sys.modules.pop("storagemon.scheduler", None)
        if getattr(storagemon, "scheduler", None) is module:
            delattr(storagemon, "scheduler")


def fake_params(key: str = "fake-fac", **extra) -> dict:
    return {"facilities": [{"facility_key": key, "listings": [LISTING]}], **extra}


def no_network(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"unexpected request {request.url}")


@pytest.fixture
def client_factory(make_client):
    return lambda: make_client(no_network)


def enable_healthcheck(monkeypatch) -> None:
    monkeypatch.setenv("HEALTHCHECK_PING_URL", "https://hc.example/ping")
    get_settings.cache_clear()


def recording_transport(sink: list[str]) -> httpx.MockTransport:
    return httpx.MockTransport(lambda request: sink.append(str(request.url)) or httpx.Response(200))


def src(base: int = 120, peak: int = 60, quiet: tuple[int | None, int | None] = (None, None)) -> Source:
    return Source(key="s", adapter="fake", enabled=True, base_interval_min=base, peak_interval_min=peak,
                  quiet_start_hour=quiet[0], quiet_end_hour=quiet[1], params={})


def add_run(session_factory, source_key: str, status: str, started_at: datetime, trigger: str = "schedule") -> None:
    with session_scope(session_factory) as s:
        s.add(ScrapeRun(source_key=source_key, trigger=trigger, started_at=started_at, status=status))


def kv_value(session_factory, key: str):
    with session_factory() as s:
        row = s.get(AppKV, key)
        return None if row is None else row.value


def kv_set(session_factory, key: str, value, updated_at: datetime) -> None:
    with session_scope(session_factory) as s:
        row = s.get(AppKV, key)
        if row is None:
            s.add(AppKV(key=key, value=value, updated_at=updated_at))
        else:
            row.value, row.updated_at = value, updated_at


def runs_of(session_factory, source_key: str) -> list[tuple[str, str]]:
    with session_factory() as s:
        rows = s.execute(
            select(ScrapeRun.trigger, ScrapeRun.status).where(ScrapeRun.source_key == source_key).order_by(ScrapeRun.id)
        ).all()
    return [tuple(r) for r in rows]


# ---------------------------------------------------------------------------------------------
# due rule
# ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("now", "due", "interval"),
    [
        (datetime(2026, 9, 28, 10, 0), True, 60),  # day 28: peak
        (datetime(2026, 9, 15, 10, 0), False, 120),  # mid-month: base
        (datetime(2026, 9, 27, 10, 0), False, 120),
        (datetime(2026, 10, 1, 10, 0), True, 60),
        (datetime(2026, 10, 3, 10, 0), True, 60),
        (datetime(2026, 10, 4, 10, 0), False, 120),
    ],
)
def test_peak_window_interval(sched, now, due, interval):
    last = now - timedelta(minutes=90)
    decision = sched.evaluate_due(src(), now, last_started_at=last, latest_status="ok")
    assert (decision.due, decision.interval_min) == (due, interval)
    assert decision.reason == ("interval elapsed" if due else "not due")
    assert decision.next_due_at == (now if due else last + timedelta(minutes=interval))


def test_peak_window_uses_oslo_day(sched):
    before = datetime(2026, 9, 27, 21, 30)  # 23:30 Oslo on the 27th
    after = datetime(2026, 9, 27, 22, 30)  # 00:30 Oslo on the 28th
    assert sched.evaluate_due(src(), before, last_started_at=before).interval_min == 120
    assert sched.evaluate_due(src(), after, last_started_at=after).interval_min == 60


@pytest.mark.parametrize(
    ("now", "quiet"),
    [
        (datetime(2026, 9, 17, 20, 59), False),  # 22:59 CEST
        (datetime(2026, 9, 17, 21, 0), True),  # 23:00
        (datetime(2026, 9, 17, 23, 30), True),  # 01:30 next day
        (datetime(2026, 9, 18, 3, 59), True),  # 05:59
        (datetime(2026, 9, 18, 4, 0), False),  # 06:00
        (datetime(2026, 12, 15, 21, 59), False),  # 22:59 CET
        (datetime(2026, 12, 15, 22, 0), True),  # 23:00 CET
        (datetime(2026, 12, 16, 4, 59), True),  # 05:59 CET
        (datetime(2026, 12, 16, 5, 0), False),  # 06:00 CET
    ],
)
def test_quiet_hours_wrap_midnight(sched, now, quiet):
    decision = sched.evaluate_due(src(quiet=(23, 6)), now, last_started_at=None)
    assert decision.due is not quiet
    assert decision.reason == ("quiet hours" if quiet else "never run")


def test_next_due_skips_quiet_hours(sched):
    last = datetime(2026, 9, 17, 20, 30)  # 22:30 Oslo; +60 min lands in quiet hours
    now = datetime(2026, 9, 17, 21, 45)
    decision = sched.evaluate_due(src(base=60, quiet=(23, 6)), now, last_started_at=last, latest_status="ok")
    assert (decision.due, decision.reason) == (False, "quiet hours")
    assert decision.next_due_at == datetime(2026, 9, 18, 4, 0)  # 06:00 Oslo
    assert sched.next_allowed_time(datetime(2026, 12, 15, 22, 10), 23, 6) == datetime(2026, 12, 16, 5, 0)
    assert sched.next_allowed_time(now, None, None) == now


@pytest.mark.parametrize(
    ("latest", "failures", "base", "minutes_ago", "due", "interval", "reason"),
    [
        ("failed", 1, 120, 31, True, 30, "retry after failure"),
        ("failed", 1, 120, 29, False, 30, "not due"),
        ("failed", 3, 120, 30, True, 30, "retry after failure"),
        ("failed", 4, 120, 31, False, 120, "not due"),  # 3 quick retries used up
        ("blocked", 1, 120, 31, False, 120, "not due"),  # no quick retry for blocked
        ("failed", 1, 20, 21, True, 20, "retry after failure"),  # interval shorter than 30 min
        ("ok", 0, 120, 119, False, 120, "not due"),
        ("ok", 0, 120, 120, True, 120, "interval elapsed"),
    ],
)
def test_retry_backoff(sched, latest, failures, base, minutes_ago, due, interval, reason):
    decision = sched.evaluate_due(src(base=base, peak=base), T0, last_started_at=T0 - timedelta(minutes=minutes_ago),
                                  latest_status=latest, consecutive_failed=failures)
    assert (decision.due, decision.interval_min, decision.reason) == (due, interval, reason)


def test_source_due_reads_run_history(sched, fake_source, session_factory):
    fake_source(base_interval_min=120, peak_interval_min=120)
    with session_factory() as s:
        assert sched.source_due(s, s.get(Source, "fake-src"), T0).reason == "never run"
    add_run(session_factory, "fake-src", "ok", T0 - timedelta(hours=5))
    for i in range(1, 4):
        add_run(session_factory, "fake-src", "failed", T0 - timedelta(hours=4) + timedelta(minutes=10 * i))
    add_run(session_factory, "fake-src", "running", T0 - timedelta(minutes=35))  # in flight: newest start counts
    with session_factory() as s:
        decision = sched.source_due(s, s.get(Source, "fake-src"), T0)
    assert (decision.due, decision.interval_min, decision.last_started_at) == (True, 30, T0 - timedelta(minutes=35))
    add_run(session_factory, "fake-src", "failed", T0 - timedelta(minutes=31))
    with session_factory() as s:
        decision = sched.source_due(s, s.get(Source, "fake-src"), T0)
    assert (decision.due, decision.interval_min) == (False, 120)  # 4 consecutive failures


# ---------------------------------------------------------------------------------------------
# lock
# ---------------------------------------------------------------------------------------------
def test_lock_takeover_and_release(sched, session_factory):
    a = sched.SchedulerLock(session_factory, "host-a:1:aaaa")
    b = sched.SchedulerLock(session_factory, "host-b:2:bbbb")
    assert a.acquire(T0)
    assert a.acquire(T0 + timedelta(minutes=1))  # own refresh
    assert not b.acquire(T0 + timedelta(minutes=5, seconds=59))  # heartbeat 4:59 old
    assert "host-a:1:aaaa" in b.holder(T0 + timedelta(minutes=2))
    assert b.acquire(T0 + timedelta(minutes=6))  # 5 min without heartbeat -> stale
    value = kv_value(session_factory, LOCK_KEY)
    assert value["owner"] == "host-b:2:bbbb" and value["heartbeat_at"] == (T0 + timedelta(minutes=6)).isoformat()
    assert not a.acquire(T0 + timedelta(minutes=7))
    assert not a.release()
    assert kv_value(session_factory, LOCK_KEY) is not None
    assert b.release()
    assert kv_value(session_factory, LOCK_KEY) is None
    assert a.acquire(T0 + timedelta(minutes=8))  # free again


def test_run_due_once_respects_live_lock_and_takes_over_stale(sched, fake_source, session_factory, client_factory):
    fake_source(params=fake_params())
    assert sched.SchedulerLock(session_factory, "other:1:x").acquire(T0 - timedelta(minutes=2))
    result = sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=RecordingNotifier())
    assert result.lock_holder is not None and "other:1:x" in str(result)
    assert result.runs == [] and runs_of(session_factory, "fake-src") == []

    later = T0 + timedelta(minutes=4)  # other's heartbeat is 6 min old
    result = sched.run_due_once(session_factory, later, client_factory=client_factory, notifier=RecordingNotifier())
    assert result.lock_holder is None
    assert [(r.source_key, r.trigger, r.status) for r in result.runs] == [("fake-src", "schedule", "ok")]
    assert kv_value(session_factory, LOCK_KEY) is None  # released after the cycle
    assert kv_value(session_factory, HEARTBEAT_KEY) is None  # only the loop writes the heartbeat


# ---------------------------------------------------------------------------------------------
# cycle
# ---------------------------------------------------------------------------------------------
def test_cycle_runs_only_due_sources(sched, fake_source, session_factory, client_factory):
    fake_source("a-src", facilities=("a-fac",), params=fake_params("a-fac"), base_interval_min=60)
    fake_source("b-src", facilities=("b-fac",), params=fake_params("b-fac"), base_interval_min=60)
    fake_source("c-src", facilities=("c-fac",), params=fake_params("c-fac"), enabled=False)
    add_run(session_factory, "b-src", "ok", T0 - timedelta(minutes=30))
    result = sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=RecordingNotifier())
    assert [(r.source_key, r.status) for r in result.runs] == [("a-src", "ok")]
    assert [(d.source_key, d.due, d.reason) for d in result.decisions] == [
        ("a-src", True, "never run"),
        ("b-src", False, "not due"),
    ]
    text = str(result)
    assert "ran a-src (schedule): ok" in text and "waiting b-src: not due" in text
    assert runs_of(session_factory, "c-src") == []
    # same time again: a-src has just run, nothing is due
    assert sched.run_due_once(session_factory, T0, client_factory=client_factory).runs == []


def test_one_failing_source_does_not_stop_the_cycle(sched, fake_source, session_factory, client_factory, monkeypatch):
    fake_source("a-src", facilities=("a-fac",), params=fake_params("a-fac"))
    fake_source("b-src", facilities=("b-fac",), params=fake_params("b-fac", **{"raise": "crash"}))
    fake_source("c-src", facilities=("c-fac",), params=fake_params("c-fac"))
    real_run_source = sched.run_source

    def flaky(session_factory, key, *args, **kwargs):
        if key == "a-src":
            raise RuntimeError("runner exploded")
        return real_run_source(session_factory, key, *args, **kwargs)

    monkeypatch.setattr(sched, "run_source", flaky)
    result = sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=RecordingNotifier())
    assert [(r.source_key, r.status) for r in result.runs] == [("a-src", "error"), ("b-src", "failed"), ("c-src", "ok")]
    assert "runner exploded" in result.runs[0].error
    assert not result.healthy and not result.pinged


def test_manual_request_bypasses_quiet_hours_and_interval(sched, fake_source, session_factory, client_factory):
    fake_source(params=fake_params(), base_interval_min=60, quiet_start_hour=23, quiet_end_hour=6)
    fake_source("off-src", facilities=("off-fac",), params=fake_params("off-fac"), enabled=False)
    night = datetime(2026, 9, 17, 22, 0)  # 00:00 Oslo
    add_run(session_factory, "fake-src", "ok", night - timedelta(minutes=5))
    requests = ["fake-src", {"source_key": "fake-src", "requested_at": "x"}, {"source_key": "nope"}, "off-src", 42]
    kv_set(session_factory, RUN_REQUESTS_KEY, requests, night)

    result = sched.run_due_once(session_factory, night, client_factory=client_factory, notifier=RecordingNotifier())
    assert [(r.source_key, r.trigger, r.status) for r in result.runs] == [("fake-src", "manual", "ok")]
    assert result.dropped_requests == [{"source_key": "nope"}, "off-src", 42]
    assert kv_value(session_factory, RUN_REQUESTS_KEY) == []
    assert runs_of(session_factory, "fake-src")[-1] == ("manual", "ok")
    assert runs_of(session_factory, "off-src") == []
    # without a request the source is not due at night
    assert sched.run_due_once(session_factory, night, client_factory=client_factory).runs == []


def test_request_added_during_a_run_survives(sched, fake_source, session_factory, client_factory, monkeypatch):
    fake_source("a-src", facilities=("a-fac",), params=fake_params("a-fac"))
    fake_source("b-src", facilities=("b-fac",), params=fake_params("b-fac"))
    kv_set(session_factory, RUN_REQUESTS_KEY, [{"source_key": "a-src"}], T0)
    real_run_source = sched.run_source

    def run_and_enqueue(session_factory, key, *args, **kwargs):
        if key == "a-src":  # the API appends a request while a-src is running
            kv_set(session_factory, RUN_REQUESTS_KEY, [{"source_key": "a-src"}, {"source_key": "b-src"}],
                   T0 + timedelta(seconds=1))
        return real_run_source(session_factory, key, *args, **kwargs)

    monkeypatch.setattr(sched, "run_source", run_and_enqueue)
    result = sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=RecordingNotifier())
    assert [(r.source_key, r.trigger) for r in result.runs] == [("a-src", "manual"), ("b-src", "schedule")]
    assert kv_value(session_factory, RUN_REQUESTS_KEY) == [{"source_key": "b-src"}]


def test_interrupt_aborts_cycle_without_ping(sched, fake_source, session_factory, client_factory, monkeypatch):
    enable_healthcheck(monkeypatch)
    fake_source("a-src", facilities=("a-fac",), params=fake_params("a-fac"))
    fake_source("b-src", facilities=("b-fac",), params=fake_params("b-fac"))
    pings: list[str] = []
    answers = iter([None, "scheduler lock lost"])
    result = sched.run_cycle(session_factory, clock=lambda: T0, client_factory=client_factory,
                             notifier=RecordingNotifier(), healthcheck_transport=recording_transport(pings),
                             interrupt=lambda: next(answers))
    assert [r.source_key for r in result.runs] == ["a-src"]
    assert result.aborted == "scheduler lock lost" and not result.pinged and pings == []


def test_staleness_alert_and_no_ping_after_failure(sched, fake_source, session_factory, client_factory, monkeypatch):
    enable_healthcheck(monkeypatch)
    pings: list[str] = []
    fake_source(params=fake_params(**{"raise": "error"}), base_interval_min=60, peak_interval_min=60)
    add_run(session_factory, "fake-src", "ok", T0 - timedelta(days=2))
    notifier = RecordingNotifier()

    result = sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=notifier,
                                healthcheck_transport=recording_transport(pings))
    assert [r.status for r in result.runs] == ["failed"]
    assert result.stale == ["fake-src"] and "stale: fake-src" in str(result)
    assert not result.pinged and pings == []
    assert any("stale" in m for m in notifier.messages)
    with session_factory() as s:
        alert = s.scalar(select(Alert).where(Alert.fingerprint == "stale:fake-src"))
        assert alert is not None and alert.resolved_at is None


def test_healthy_cycle_pings_and_resolves_staleness(sched, fake_source, session_factory, client_factory,
                                                    set_source_params, monkeypatch):
    enable_healthcheck(monkeypatch)
    pings: list[str] = []
    fake_source(params=fake_params(**{"raise": "error"}), base_interval_min=60, peak_interval_min=60)
    add_run(session_factory, "fake-src", "ok", T0 - timedelta(days=2))
    notifier = RecordingNotifier()
    sched.run_due_once(session_factory, T0, client_factory=client_factory, notifier=notifier,
                       healthcheck_transport=recording_transport(pings))

    set_source_params("fake-src", fake_params())
    later = T0 + timedelta(minutes=31)  # quick retry after the failure
    result = sched.run_due_once(session_factory, later, client_factory=client_factory, notifier=notifier,
                                healthcheck_transport=recording_transport(pings))
    assert [(r.status, r.trigger) for r in result.runs] == [("ok", "schedule")]
    assert result.stale == [] and result.healthy and result.pinged
    assert pings == ["https://hc.example/ping"]
    with session_factory() as s:
        assert s.scalar(select(Alert.resolved_at).where(Alert.fingerprint == "stale:fake-src")) == later


def test_cycle_without_due_sources_still_pings(sched, session_factory, monkeypatch):
    enable_healthcheck(monkeypatch)
    pings: list[str] = []
    result = sched.run_due_once(session_factory, T0, healthcheck_transport=recording_transport(pings))
    assert result.runs == [] and result.pinged and pings == ["https://hc.example/ping"]
    assert str(result).startswith("no sources due")


def test_recover_abandoned_runs(sched, fake_source, session_factory):
    fake_source()
    add_run(session_factory, "fake-src", "running", T0 - timedelta(hours=2))
    add_run(session_factory, "fake-src", "running", T0 - timedelta(minutes=10))
    assert sched.recover_abandoned_runs(session_factory, T0) == 1
    assert [status for _, status in runs_of(session_factory, "fake-src")] == ["failed", "running"]


def test_check_stale_once_text(sched, fake_source, session_factory):
    fake_source()
    assert sched.check_stale_once(session_factory, T0, notifier=RecordingNotifier()) == "no stale sources"
    add_run(session_factory, "fake-src", "failed", T0 - timedelta(days=1))
    assert sched.check_stale_once(session_factory, T0, notifier=RecordingNotifier()).startswith("stale: fake-src")


# ---------------------------------------------------------------------------------------------
# loop
# ---------------------------------------------------------------------------------------------
REGISTRY_YAML = """
districts:
  - key: d1
    name_ru: Test
operators:
  - key: op1
    name: Test operator
sources:
  - key: fake-src
    adapter: fake
    base_interval_min: 60
    peak_interval_min: 30
    params:
      facilities:
        - facility_key: fake-fac
          listings:
            - external_id: u1
              category: container
              available: true
facilities:
  - key: fake-fac
    operator: op1
    source: fake-src
    name: Fake facility
    district: d1
"""


class TickingStop(threading.Event):
    """Stop event for run_forever: each wait advances the fake clock; set after ``ticks`` waits."""

    def __init__(self, clock: FakeClock, ticks: int) -> None:
        super().__init__()
        self.clock = clock
        self.ticks = ticks
        self.waits: list[float | None] = []

    def wait(self, timeout: float | None = None) -> bool:
        self.waits.append(timeout)
        self.clock.advance(seconds=timeout or 0)
        if len(self.waits) >= self.ticks:
            self.set()
        return self.is_set()


def test_run_forever_seeds_runs_heartbeats_and_releases(sched, session_factory, clock, client_factory, tmp_path,
                                                        monkeypatch):
    registry = tmp_path / "sources.yaml"
    registry.write_text(REGISTRY_YAML, encoding="utf-8")
    seeds: list[datetime] = []
    real_sync = sched.seed_sync
    monkeypatch.setattr(sched, "seed_sync", lambda sf, path: seeds.append(clock.now()) or real_sync(sf, path))
    stop = TickingStop(clock, ticks=4)
    handler_before = signal.getsignal(signal.SIGTERM)

    sched.run_forever(session_factory, stop_event=stop, tick_seconds=300, clock=clock.now, registry_path=registry,
                      client_factory=client_factory, notifier=RecordingNotifier(), owner="me:1:test")

    assert seeds == [T0, T0 + timedelta(minutes=10)]  # on start and again after 10 min
    assert runs_of(session_factory, "fake-src") == [("schedule", "ok")]  # 60 min interval: once in 15 min
    assert stop.waits == [300, 300, 300, 300]
    assert kv_value(session_factory, LOCK_KEY) is None
    heartbeat = kv_value(session_factory, HEARTBEAT_KEY)
    assert heartbeat["state"] == "stopped" and heartbeat["owner"] == "me:1:test"
    assert heartbeat["last_cycle"]["healthy"] is True
    with session_factory() as s:
        assert s.get(AppKV, HEARTBEAT_KEY).updated_at == T0 + timedelta(minutes=20)
    assert signal.getsignal(signal.SIGTERM) == handler_before


def test_run_forever_stands_by_while_lock_is_held(sched, fake_source, session_factory, clock, client_factory):
    fake_source(params=fake_params())
    assert sched.SchedulerLock(session_factory, "other:1:x").acquire(T0 + timedelta(hours=1))  # fresh throughout
    stop = TickingStop(clock, ticks=3)
    sched.run_forever(session_factory, stop_event=stop, tick_seconds=60, clock=clock.now, sync_registry=False,
                      client_factory=client_factory, install_signal_handlers=False)
    assert runs_of(session_factory, "fake-src") == []
    assert kv_value(session_factory, LOCK_KEY)["owner"] == "other:1:x"
    assert kv_value(session_factory, HEARTBEAT_KEY) is None


def test_run_forever_survives_a_failing_tick(sched, session_factory, clock, monkeypatch):
    calls: list[datetime] = []

    def boom_then_ok(session_factory, *, clock, **kwargs):
        calls.append(clock())
        if len(calls) == 1:
            raise RuntimeError("db hiccup")
        return sched.CycleResult(started_at=clock())

    monkeypatch.setattr(sched, "run_cycle", boom_then_ok)
    stop = TickingStop(clock, ticks=2)
    sched.run_forever(session_factory, stop_event=stop, tick_seconds=60, clock=clock.now, sync_registry=False,
                      install_signal_handlers=False)
    assert calls == [T0, T0 + timedelta(minutes=1)]
    assert kv_value(session_factory, LOCK_KEY) is None


def test_signal_handler_requests_stop_then_interrupts(sched):
    stop = threading.Event()
    before = signal.getsignal(signal.SIGTERM)
    restore = sched._install_signal_handlers(stop)
    try:
        handler = signal.getsignal(signal.SIGTERM)
        assert handler is not before
        handler(signal.SIGTERM, None)
        assert stop.is_set()
        with pytest.raises(KeyboardInterrupt):
            handler(signal.SIGINT, None)
    finally:
        restore()
    assert signal.getsignal(signal.SIGTERM) == before


def test_heartbeat_thread_beats_until_stopped(sched):
    beats: list[float] = []
    thread = sched._HeartbeatThread(lambda: beats.append(time.monotonic()), interval_s=0.01)
    thread.start()
    deadline = time.monotonic() + 5
    while len(beats) < 3 and time.monotonic() < deadline:
        time.sleep(0.01)
    thread.stop()
    count = len(beats)
    time.sleep(0.05)
    assert count >= 3 and len(beats) == count


def test_scheduler_beat_refreshes_lock_and_heartbeat(sched, session_factory, clock):
    scheduler = sched.Scheduler(session_factory, clock=clock.now, owner="me:1:test", sync_registry=False)
    assert scheduler.beat()
    clock.advance(minutes=3)
    assert scheduler.beat()
    with session_factory() as s:
        assert s.get(AppKV, LOCK_KEY).updated_at == T0 + timedelta(minutes=3)
        assert s.get(AppKV, HEARTBEAT_KEY).value["state"] == "running"
    assert sched.SchedulerLock(session_factory, "other:1:x").acquire(T0 + timedelta(minutes=9))  # stale -> taken
    clock.advance(minutes=7)  # T0+10: other's heartbeat is 1 min old
    assert not scheduler.beat()
    scheduler.shutdown()  # not ours: left alone
    assert kv_value(session_factory, LOCK_KEY)["owner"] == "other:1:x"
    assert kv_value(session_factory, HEARTBEAT_KEY)["state"] == "running"


def test_shutdown_releases_lock_taken_by_heartbeat(sched, session_factory, clock):
    scheduler = sched.Scheduler(session_factory, clock=clock.now, owner="me:1:test", sync_registry=False)
    assert scheduler.beat() and not scheduler.is_holder  # e.g. the heartbeat thread re-took it during standby
    scheduler.shutdown()
    assert kv_value(session_factory, LOCK_KEY) is None
    assert kv_value(session_factory, HEARTBEAT_KEY)["state"] == "stopped"


def test_heartbeat_thread_detects_a_hung_loop(sched, fake_source, session_factory, clock, monkeypatch):
    """HEARTBEAT-MASKS-HANG: the heartbeat thread must not hide a main loop stuck inside a run."""
    fake_source(params=fake_params(), base_interval_min=60, peak_interval_min=60)
    add_run(session_factory, "fake-src", "ok", T0 - timedelta(hours=7))  # stale threshold max(3 h, 6 h)
    notifier = RecordingNotifier()
    scheduler = sched.Scheduler(session_factory, clock=clock.now, owner="me:1:test", sync_registry=False,
                                notifier=notifier, heartbeat_interval_s=None)
    heartbeats: list[dict] = []
    fake_clock = clock  # run_cycle's own ``clock`` argument is a plain callable

    def hung_cycle(session_factory, *, clock, interrupt, **kwargs):
        started = clock()
        assert interrupt() is None  # a source run starts ...
        for _ in range(4):  # ... and never returns, while the heartbeat thread keeps beating
            fake_clock.advance(minutes=20)
            assert scheduler.beat()
            heartbeats.append(kv_value(session_factory, HEARTBEAT_KEY))
        return sched.CycleResult(started_at=started)

    monkeypatch.setattr(sched, "run_cycle", hung_cycle)
    scheduler.tick()
    assert [h["progress_at"] for h in heartbeats] == [T0.isoformat()] * 4
    stale = [m for m in notifier.messages if "stale" in m]
    assert len(stale) == 1  # checked from the heartbeat thread once the loop was stuck > 1 h (T0+80m)
    assert kv_value(session_factory, HEARTBEAT_KEY)["progress_at"] == (T0 + timedelta(minutes=80)).isoformat()
