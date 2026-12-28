"""Scheduler loop (spec §9) plus per-cycle staleness alerts and healthcheck ping (spec §8).

Entry points used by the CLI: ``run_forever(session_factory)``, ``run_due_once(session_factory)``,
``run_source_once(session_factory, key)`` and ``check_stale_once(session_factory)``.

Lock: ``app_kv['scheduler_lock']`` = {owner, host, pid, acquired_at, heartbeat_at}; the row's
``updated_at`` is the heartbeat. It is taken when free, already ours, or not refreshed for 5 min.
Writes are compare-and-set on ``updated_at`` so two processes cannot both win. The loop refreshes
it every tick, before every source run and from a background thread (one run with HTTP retries
can take longer than 5 min). ``run_due_once`` and ``run_source_once`` take the same lock for their
single cycle/run, so a CLI ``run-due`` or ``run-source`` never runs sources in parallel with a
live scheduler.
Heartbeat for the API: ``app_kv['scheduler_heartbeat']`` = {at, owner, state: running|stopped,
last_cycle, progress_at}; ``updated_at`` is the heartbeat time (naive UTC). Only the loop writes it.
``progress_at`` is written by the main loop thread only (tick start, before each source run, cycle
end); the background thread keeps the row fresh even while the main thread hangs (e.g. a server
trickling bytes past the per-read timeout), so ``/api/health`` reports ``degraded`` when
``progress_at`` is older than ``LOOP_STUCK_AFTER``, and while that holds the heartbeat thread runs
the staleness check itself (the loop that normally runs it is the one that is stuck).

Due rule per enabled source (``evaluate_due``):
- quiet hours (Oslo hour in [start, end), wraps midnight) -> not due;
- never run -> due;
- else due when now >= latest run start (any trigger/status) + wait. wait = peak_interval_min if
  the Oslo day-of-month is >= 28 or <= 3, else base_interval_min; while the latest finished run is
  ``failed`` and the source has at most 3 consecutive failed/blocked runs, wait = min(interval,
  30 min) (quick retry). ``blocked`` runs never get quick retries (do not hammer a site that blocks us).

Manual runs: ``app_kv['run_requests']`` is a list whose items are a source key string or a dict
with ``source_key`` (``source``/``key`` also accepted). Each requested enabled source runs once
per cycle, first, with trigger ``manual``, bypassing quiet hours and interval; its entries are
removed after the run (compare-and-set, so requests appended meanwhile survive). Entries for
unknown or disabled sources, or without a key, are dropped with a warning.

Cycle: mark runs stuck in ``running`` for > 1 h as failed -> manual runs -> due scheduled runs,
sequentially -> staleness check (``checks.check_stale``) -> healthcheck ping if no run was
failed/blocked, no source raised and no internal step failed. One failing source never stops
the cycle; an exception in a tick never stops the loop. SIGTERM/SIGINT: stop after the current
run and release the lock; a second signal aborts the current run.
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from storagemon.alerts import Notifier, ping_healthcheck
from storagemon.checks import FAILED_STATUSES, check_stale, consecutive_failures, current_interval_min
from storagemon.config import Settings, get_settings
from storagemon.db.models import AppKV, ScrapeRun, Source
from storagemon.db.session import SessionFactory, session_scope
from storagemon.http import PoliteClient
from storagemon.runner import RunOutcome, run_source
from storagemon.seed import sync as seed_sync
from storagemon.timeutil import ensure_utc_naive, in_quiet_hours, now_utc, to_oslo

log = logging.getLogger(__name__)

LOCK_KEY = "scheduler_lock"
HEARTBEAT_KEY = "scheduler_heartbeat"
RUN_REQUESTS_KEY = "run_requests"

TICK_SECONDS = 60
LOCK_STALE_AFTER = timedelta(minutes=5)
HEARTBEAT_INTERVAL_S = 60.0
SEED_EVERY = timedelta(minutes=10)
RETRY_INTERVAL_MIN = 30
MAX_QUICK_RETRIES = 3
ABANDONED_RUN_AFTER = timedelta(hours=1)
LOOP_STUCK_AFTER = timedelta(hours=1)  # same value in api/routers/health.py
CAS_ATTEMPTS = 5

Clock = Callable[[], datetime]
ClientFactory = Callable[[], PoliteClient]


# ---------------------------------------------------------------------------------------------
# app_kv helpers (compare-and-set on updated_at)
# ---------------------------------------------------------------------------------------------
def _kv_row(session_factory: SessionFactory, key: str) -> tuple[Any, datetime] | None:
    with session_factory() as session:
        row = session.get(AppKV, key)
        return None if row is None else (row.value, row.updated_at)


def _kv_insert(session_factory: SessionFactory, key: str, value: Any, now: datetime) -> bool:
    try:
        with session_scope(session_factory) as session:
            session.add(AppKV(key=key, value=value, updated_at=now))
    except IntegrityError:
        return False
    return True


def _kv_replace(session_factory: SessionFactory, key: str, expected_updated_at: datetime, value: Any, now: datetime) -> bool:
    """Write only if the row was not changed since it was read."""
    with session_scope(session_factory) as session:
        result = session.execute(
            update(AppKV)
            .where(AppKV.key == key, AppKV.updated_at == expected_updated_at)
            .values(value=value, updated_at=now)
            .execution_options(synchronize_session=False)
        )
        return result.rowcount == 1


def _kv_put(session_factory: SessionFactory, key: str, value: Any, now: datetime) -> None:
    with session_scope(session_factory) as session:
        row = session.get(AppKV, key)
        if row is None:
            session.add(AppKV(key=key, value=value, updated_at=now))
        else:
            row.value = value
            row.updated_at = now


# ---------------------------------------------------------------------------------------------
# lock
# ---------------------------------------------------------------------------------------------
def default_owner() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"


def _owner_of(value: Any) -> str | None:
    return value.get("owner") if isinstance(value, dict) else None


class SchedulerLock:
    def __init__(
        self,
        session_factory: SessionFactory,
        owner: str | None = None,
        *,
        stale_after: timedelta = LOCK_STALE_AFTER,
    ) -> None:
        self._session_factory = session_factory
        self.owner = owner or default_owner()
        self.stale_after = stale_after
        self._mutex = threading.Lock()

    def _value(self, now: datetime, previous: Any) -> dict[str, Any]:
        acquired = previous.get("acquired_at") if _owner_of(previous) == self.owner else None
        return {
            "owner": self.owner,
            "host": socket.gethostname(),
            "pid": os.getpid(),
            "acquired_at": acquired or now.isoformat(),
            "heartbeat_at": now.isoformat(),
        }

    def holder(self, now: datetime | None = None) -> str | None:
        """Human-readable description of the current holder, or None when the lock is free."""
        row = _kv_row(self._session_factory, LOCK_KEY)
        if row is None:
            return None
        value, updated_at = row
        age = int(((now or now_utc()) - updated_at).total_seconds())
        return f"{_owner_of(value) or value!r} (heartbeat {age}s ago)"

    def is_owned(self) -> bool:
        row = _kv_row(self._session_factory, LOCK_KEY)
        return row is not None and _owner_of(row[0]) == self.owner

    def acquire(self, now: datetime) -> bool:
        """Take the lock if it is free, ours or stale, and refresh its heartbeat. Never raises."""
        with self._mutex:
            try:
                for _ in range(CAS_ATTEMPTS):
                    row = _kv_row(self._session_factory, LOCK_KEY)
                    if row is None:
                        if _kv_insert(self._session_factory, LOCK_KEY, self._value(now, None), now):
                            return True
                        continue
                    value, updated_at = row
                    mine = _owner_of(value) == self.owner
                    if not mine and now - updated_at < self.stale_after:
                        return False
                    if _kv_replace(self._session_factory, LOCK_KEY, updated_at, self._value(now, value), now):
                        if not mine:
                            log.warning("took over stale scheduler lock from %s (heartbeat %s)", _owner_of(value), updated_at)
                        return True
                return False
            except SQLAlchemyError:
                log.exception("scheduler lock update failed")
                return False

    def release(self) -> bool:
        """Delete the lock row if we hold it. Never raises."""
        with self._mutex:
            try:
                row = _kv_row(self._session_factory, LOCK_KEY)
                if row is None or _owner_of(row[0]) != self.owner:
                    return False
                with session_scope(self._session_factory) as session:
                    result = session.execute(
                        delete(AppKV)
                        .where(AppKV.key == LOCK_KEY, AppKV.updated_at == row[1])
                        .execution_options(synchronize_session=False)
                    )
                    return result.rowcount == 1
            except SQLAlchemyError:
                log.exception("scheduler lock release failed")
                return False


class _HeartbeatThread:
    """Calls ``beat`` every ``interval_s`` seconds until stopped."""

    def __init__(self, beat: Callable[[], object], interval_s: float) -> None:
        self._beat = beat
        self._interval_s = interval_s
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="scheduler-heartbeat", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self, timeout_s: float = 30.0) -> None:
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join(timeout_s)

    def _loop(self) -> None:
        while not self._stop.wait(self._interval_s):
            try:
                self._beat()
            except Exception:  # noqa: BLE001
                log.exception("scheduler heartbeat failed")


# ---------------------------------------------------------------------------------------------
# due rule
# ---------------------------------------------------------------------------------------------
@dataclass
class DueDecision:
    source_key: str
    due: bool
    reason: str  # "quiet hours" | "never run" | "interval elapsed" | "retry after failure" | "not due"
    interval_min: int  # effective wait after the latest run (quick retry applied)
    last_started_at: datetime | None
    next_due_at: datetime  # earliest time >= now outside quiet hours at which a scheduled run may start


def next_allowed_time(t: datetime, start_hour: int | None, end_hour: int | None) -> datetime:
    """``t`` itself, or the full Oslo hour at which the quiet hours containing ``t`` end."""
    if not in_quiet_hours(start_hour, end_hour, t):
        return t
    # Oslo offsets are whole hours, so UTC hour boundaries are Oslo hour boundaries.
    candidate = t.replace(minute=0, second=0, microsecond=0)
    for _ in range(26):
        candidate += timedelta(hours=1)
        if not in_quiet_hours(start_hour, end_hour, candidate):
            return candidate
    return t


def effective_interval_min(source: Source, now: datetime, latest_status: str | None, consecutive_failed: int) -> tuple[int, bool]:
    """(wait in minutes after the latest run, whether it is a quick retry)."""
    interval = current_interval_min(source, now)
    if latest_status == "failed" and 1 <= consecutive_failed <= MAX_QUICK_RETRIES:
        return min(interval, RETRY_INTERVAL_MIN), True
    return interval, False


def evaluate_due(
    source: Source,
    now: datetime,
    *,
    last_started_at: datetime | None,
    latest_status: str | None = None,
    consecutive_failed: int = 0,
) -> DueDecision:
    """Pure due rule; ``latest_status`` is the status of the latest finished run."""
    wait_min, retry = effective_interval_min(source, now, latest_status, consecutive_failed)
    earliest = now if last_started_at is None else last_started_at + timedelta(minutes=wait_min)
    next_due = next_allowed_time(max(earliest, now), source.quiet_start_hour, source.quiet_end_hour)
    if in_quiet_hours(source.quiet_start_hour, source.quiet_end_hour, now):
        due, reason = False, "quiet hours"
    elif last_started_at is None:
        due, reason = True, "never run"
    elif now >= earliest:
        due, reason = True, "retry after failure" if retry else "interval elapsed"
    else:
        due, reason = False, "not due"
    return DueDecision(source.key, due, reason, wait_min, last_started_at, next_due)


def source_due(session: Session, source: Source, now: datetime) -> DueDecision:
    last_started_at = session.scalar(
        select(ScrapeRun.started_at)
        .where(ScrapeRun.source_key == source.key)
        .order_by(ScrapeRun.started_at.desc(), ScrapeRun.id.desc())
        .limit(1)
    )
    latest_status = session.scalar(
        select(ScrapeRun.status)
        .where(ScrapeRun.source_key == source.key, ScrapeRun.status != "running")
        .order_by(ScrapeRun.started_at.desc(), ScrapeRun.id.desc())
        .limit(1)
    )
    failures = consecutive_failures(session, source.key) if latest_status == "failed" else 0
    return evaluate_due(
        source, now, last_started_at=last_started_at, latest_status=latest_status, consecutive_failed=failures
    )


def due_decisions(session: Session, now: datetime | None = None) -> list[DueDecision]:
    """Decisions for every enabled source, ordered by key."""
    now = now or now_utc()
    sources = session.scalars(select(Source).where(Source.enabled.is_(True)).order_by(Source.key))
    return [source_due(session, source, now) for source in sources]


# ---------------------------------------------------------------------------------------------
# manual run requests
# ---------------------------------------------------------------------------------------------
def request_source_key(item: Any) -> str | None:
    if isinstance(item, str):
        return item or None
    if isinstance(item, dict):
        for name in ("source_key", "source", "key"):
            value = item.get(name)
            if isinstance(value, str) and value:
                return value
    return None


def _as_request_list(value: Any) -> list[Any]:
    if value is None:
        return []
    return list(value) if isinstance(value, list) else [value]


def pending_run_requests(session_factory: SessionFactory) -> list[Any]:
    row = _kv_row(session_factory, RUN_REQUESTS_KEY)
    return [] if row is None else _as_request_list(row[0])


def remove_run_requests(session_factory: SessionFactory, keys: set[str | None]) -> int:
    """Remove entries whose source key is in ``keys`` (None matches entries without a key)."""
    for _ in range(CAS_ATTEMPTS):
        row = _kv_row(session_factory, RUN_REQUESTS_KEY)
        if row is None:
            return 0
        value, updated_at = row
        items = _as_request_list(value)
        keep = [item for item in items if request_source_key(item) not in keys]
        if len(keep) == len(items) and isinstance(value, list):
            return 0
        if _kv_replace(session_factory, RUN_REQUESTS_KEY, updated_at, keep, now_utc()):
            return len(items) - len(keep)
    log.warning("could not update app_kv[%s] after %d attempts", RUN_REQUESTS_KEY, CAS_ATTEMPTS)
    return 0


# ---------------------------------------------------------------------------------------------
# cycle
# ---------------------------------------------------------------------------------------------
def recover_abandoned_runs(session_factory: SessionFactory, now: datetime, older_than: timedelta = ABANDONED_RUN_AFTER) -> int:
    """Mark runs left in ``running`` (process died mid-run) as failed; finished_at stays NULL."""
    with session_scope(session_factory) as session:
        runs = session.scalars(
            select(ScrapeRun).where(ScrapeRun.status == "running", ScrapeRun.started_at < now - older_than)
        ).all()
        for run in runs:
            run.status = "failed"
            run.error_text = f"abandoned: still running after {older_than} (process ended mid-run?)"
    if runs:
        log.warning("marked %d abandoned run(s) as failed", len(runs))
    return len(runs)


@dataclass
class CycleRun:
    source_key: str
    trigger: str
    status: str  # run status, or "error" when run_source itself raised
    run_id: int | None = None
    error: str | None = None


@dataclass
class CycleResult:
    started_at: datetime
    decisions: list[DueDecision] = field(default_factory=list)
    runs: list[CycleRun] = field(default_factory=list)
    dropped_requests: list[Any] = field(default_factory=list)
    stale: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)  # internal steps that failed (DB, staleness, ...)
    aborted: str | None = None  # "stop requested" | "scheduler lock lost"
    lock_holder: str | None = None  # run_due_once only: another process holds the lock, nothing ran
    pinged: bool = False

    @property
    def failed_runs(self) -> list[CycleRun]:
        return [r for r in self.runs if r.status in (*FAILED_STATUSES, "error")]

    @property
    def healthy(self) -> bool:
        return self.lock_holder is None and self.aborted is None and not self.errors and not self.failed_runs

    def summary(self) -> dict[str, Any]:
        return {
            "started_at": self.started_at.isoformat(),
            "runs": [{"source_key": r.source_key, "trigger": r.trigger, "status": r.status, "run_id": r.run_id} for r in self.runs],
            "stale": list(self.stale),
            "errors": list(self.errors),
            "aborted": self.aborted,
            "healthy": self.healthy,
        }

    def __str__(self) -> str:
        if self.lock_holder is not None:
            return f"scheduler lock held by {self.lock_holder}; nothing run"
        lines = [
            f"ran {r.source_key} ({r.trigger}): {r.status}" + (f" run={r.run_id}" if r.run_id is not None else "")
            for r in self.runs
        ] or ["no sources due"]
        ran = {r.source_key for r in self.runs}
        for d in self.decisions:
            if not d.due and d.source_key not in ran:
                lines.append(f"waiting {d.source_key}: {d.reason}; next due {to_oslo(d.next_due_at):%Y-%m-%d %H:%M %Z}")
        lines += [f"dropped run request: {item!r}" for item in self.dropped_requests]
        lines.append(f"stale: {', '.join(self.stale)}" if self.stale else "no stale sources")
        lines += [f"error: {e}" for e in self.errors]
        if self.aborted:
            lines.append(f"aborted: {self.aborted}")
        return "\n".join(lines)


def run_cycle(
    session_factory: SessionFactory,
    *,
    clock: Clock = now_utc,
    settings: Settings | None = None,
    notifier: Notifier | None = None,
    client_factory: ClientFactory | None = None,
    healthcheck_transport: httpx.BaseTransport | None = None,
    interrupt: Callable[[], str | None] | None = None,
) -> CycleResult:
    """One scheduler cycle. The caller must hold the lock; ``interrupt`` is asked before each run
    and a non-None answer (the reason) ends the cycle without staleness check or ping."""
    settings = settings or get_settings()
    result = CycleResult(started_at=clock())
    try:
        recover_abandoned_runs(session_factory, result.started_at)
    except SQLAlchemyError as exc:
        log.exception("recovering abandoned runs failed")
        result.errors.append(f"recover abandoned runs: {type(exc).__name__}")

    requests = pending_run_requests(session_factory)
    with session_factory() as session:
        enabled = {s.key for s in session.scalars(select(Source).where(Source.enabled.is_(True)))}
        result.decisions = due_decisions(session, result.started_at)

    manual: list[str] = []
    dropped_keys: set[str | None] = set()
    for item in requests:
        key = request_source_key(item)
        if key is None or key not in enabled:
            result.dropped_requests.append(item)
            dropped_keys.add(key)
        elif key not in manual:
            manual.append(key)
    if dropped_keys:
        log.warning("dropping run requests for unknown/disabled sources: %r", result.dropped_requests)
        remove_run_requests(session_factory, dropped_keys)

    plan = [(key, "manual") for key in manual]
    plan += [(d.source_key, "schedule") for d in result.decisions if d.due and d.source_key not in manual]
    for key, trigger in plan:
        reason = interrupt() if interrupt is not None else None
        if reason is not None:
            result.aborted = reason
            log.warning("scheduler cycle aborted: %s", reason)
            return result
        result.runs.append(_run_one(session_factory, key, trigger, clock, settings, notifier, client_factory))

    try:
        stale = check_stale(session_factory, clock(), notifier=notifier, settings=settings)
        result.stale = [s.source_key for s in stale]
    except Exception as exc:  # noqa: BLE001
        log.exception("staleness check failed")
        result.errors.append(f"staleness check: {type(exc).__name__}: {exc}")

    if result.healthy:
        result.pinged = ping_healthcheck(settings=settings, transport=healthcheck_transport)
    return result


def _run_one(
    session_factory: SessionFactory,
    key: str,
    trigger: str,
    clock: Clock,
    settings: Settings,
    notifier: Notifier | None,
    client_factory: ClientFactory | None,
) -> CycleRun:
    client = client_factory() if client_factory is not None else None
    try:
        outcome = run_source(session_factory, key, trigger, now=clock(), client=client, settings=settings, notifier=notifier)
        if not isinstance(outcome, RunOutcome):
            raise TypeError(f"run_source returned {type(outcome).__name__}")
        return CycleRun(key, trigger, outcome.status, outcome.run_id, outcome.error_text)
    except Exception as exc:  # noqa: BLE001 - one source must never stop the cycle
        log.exception("run of source %s raised", key)
        return CycleRun(key, trigger, "error", None, f"{type(exc).__name__}: {exc}")
    finally:
        if client is not None:
            client.close()
        if trigger == "manual":
            try:
                remove_run_requests(session_factory, {key})
            except SQLAlchemyError:
                log.exception("removing run request for %s failed", key)


# ---------------------------------------------------------------------------------------------
# loop
# ---------------------------------------------------------------------------------------------
class Scheduler:
    """State of the long-running loop: lock ownership, heartbeat thread, registry sync timer."""

    def __init__(
        self,
        session_factory: SessionFactory,
        *,
        settings: Settings | None = None,
        notifier: Notifier | None = None,
        clock: Clock = now_utc,
        registry_path: str | Path | None = None,
        sync_registry: bool = True,
        client_factory: ClientFactory | None = None,
        healthcheck_transport: httpx.BaseTransport | None = None,
        heartbeat_interval_s: float | None = HEARTBEAT_INTERVAL_S,
        stop_event: threading.Event | None = None,
        owner: str | None = None,
    ) -> None:
        self.session_factory = session_factory
        self.settings = settings or get_settings()
        self.notifier = notifier
        self.clock = clock
        self.registry_path = registry_path
        self.sync_registry = sync_registry
        self.client_factory = client_factory
        self.healthcheck_transport = healthcheck_transport
        self.heartbeat_interval_s = heartbeat_interval_s
        self.stop_event = stop_event if stop_event is not None else threading.Event()
        self.lock = SchedulerLock(session_factory, owner)
        self.is_holder = False
        self.last_seed_at: datetime | None = None
        self.last_cycle: CycleResult | None = None
        self.progress_at: datetime | None = None  # set by the main loop thread only
        self._heartbeat: _HeartbeatThread | None = None

    def _write_heartbeat(self, now: datetime, state: str) -> None:
        value = {
            "at": now.isoformat(),
            "owner": self.lock.owner,
            "state": state,
            "last_cycle": self.last_cycle.summary() if self.last_cycle else None,
            "progress_at": self.progress_at.isoformat() if self.progress_at else None,
        }
        _kv_put(self.session_factory, HEARTBEAT_KEY, value, now)

    def beat(self) -> bool:
        """Refresh the lock and the heartbeat row; False if another process holds the lock.
        While the main loop is stuck, also runs the staleness check (alerts)."""
        now = self.clock()
        if not self.lock.acquire(now):
            return False
        self._write_heartbeat(now, "running")
        progress_at = self.progress_at
        if progress_at is not None and now - progress_at > LOOP_STUCK_AFTER:
            log.error("scheduler loop made no progress since %s; running the staleness check from the heartbeat", progress_at)
            try:
                check_stale(self.session_factory, now, notifier=self.notifier, settings=self.settings)
            except Exception:  # noqa: BLE001
                log.exception("staleness check from the heartbeat failed")
        return True

    def _interrupt(self) -> str | None:
        if self.stop_event.is_set():
            return "stop requested"
        now = self.clock()
        if not self.lock.acquire(now):
            self.is_holder = False
            return "scheduler lock lost"
        self.progress_at = now
        return None

    def _maybe_seed(self, now: datetime) -> None:
        if not self.sync_registry or (self.last_seed_at is not None and now - self.last_seed_at < SEED_EVERY):
            return
        self.last_seed_at = now  # also on failure: retry in 10 min, not every tick
        try:
            report = seed_sync(self.session_factory, self.registry_path)
            log.info("registry synced: %s", report.summary())
        except Exception:  # noqa: BLE001 - keep scheduling with the config already in the DB
            log.exception("registry sync failed; keeping current DB config")

    def tick(self) -> CycleResult | None:
        """One loop iteration; None when another process holds the lock (standby)."""
        now = self.clock()
        self.progress_at = now  # standing by is progress too
        if not self.lock.acquire(now):
            if self.is_holder:
                log.error("scheduler lock lost to %s", self.lock.holder(now))
            else:
                log.info("scheduler lock held by %s; standing by", self.lock.holder(now))
            self.is_holder = False
            return None
        if not self.is_holder:
            log.info("scheduler lock acquired as %s", self.lock.owner)
            self.is_holder = True
            self._start_heartbeat()
        self._write_heartbeat(now, "running")
        self._maybe_seed(now)
        result = run_cycle(
            self.session_factory,
            clock=self.clock,
            settings=self.settings,
            notifier=self.notifier,
            client_factory=self.client_factory,
            healthcheck_transport=self.healthcheck_transport,
            interrupt=self._interrupt,
        )
        self.last_cycle = result
        self.progress_at = self.clock()
        if result.runs or result.aborted or result.errors:
            log.info("scheduler cycle: %s", str(result).replace("\n", "; "))
        if self.is_holder:
            self.beat()
        return result

    def _start_heartbeat(self) -> None:
        if self._heartbeat is None and self.heartbeat_interval_s:
            self._heartbeat = _HeartbeatThread(self.beat, self.heartbeat_interval_s)
            self._heartbeat.start()

    def shutdown(self) -> None:
        """Stop the heartbeat thread, mark the heartbeat stopped and release the lock."""
        if self._heartbeat is not None:
            self._heartbeat.stop()
            self._heartbeat = None
        self.is_holder = False
        try:
            # Ownership is re-read: the heartbeat thread may have re-taken the lock during standby.
            if not self.lock.is_owned():
                return
            self._write_heartbeat(self.clock(), "stopped")
        except SQLAlchemyError:
            log.exception("writing final heartbeat failed")
        if self.lock.release():
            log.info("scheduler lock released")


def _install_signal_handlers(stop_event: threading.Event) -> Callable[[], None]:
    """SIGTERM/SIGINT: first stops after the current run, second raises KeyboardInterrupt.
    Returns a function restoring the previous handlers (no-op outside the main thread)."""
    if threading.current_thread() is not threading.main_thread():
        return lambda: None

    def handler(signum: int, _frame: object) -> None:
        if stop_event.is_set():
            raise KeyboardInterrupt
        log.info("received %s; stopping after the current run", signal.Signals(signum).name)
        stop_event.set()

    previous: dict[int, Any] = {}
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            previous[sig] = signal.signal(sig, handler)
        except (ValueError, OSError):
            pass

    def restore() -> None:
        for sig, prev in previous.items():
            try:
                signal.signal(sig, prev if prev is not None else signal.SIG_DFL)
            except (ValueError, OSError, TypeError):
                pass

    return restore


def run_forever(
    session_factory: SessionFactory,
    *,
    stop_event: threading.Event | None = None,
    tick_seconds: float = TICK_SECONDS,
    settings: Settings | None = None,
    notifier: Notifier | None = None,
    clock: Clock = now_utc,
    registry_path: str | Path | None = None,
    sync_registry: bool = True,
    client_factory: ClientFactory | None = None,
    healthcheck_transport: httpx.BaseTransport | None = None,
    heartbeat_interval_s: float | None = HEARTBEAT_INTERVAL_S,
    install_signal_handlers: bool = True,
    owner: str | None = None,
) -> None:
    """Loop until ``stop_event`` is set (or SIGTERM/SIGINT); always releases the lock on exit."""
    stop = stop_event if stop_event is not None else threading.Event()
    scheduler = Scheduler(
        session_factory,
        settings=settings,
        notifier=notifier,
        clock=clock,
        registry_path=registry_path,
        sync_registry=sync_registry,
        client_factory=client_factory,
        healthcheck_transport=healthcheck_transport,
        heartbeat_interval_s=heartbeat_interval_s,
        stop_event=stop,
        owner=owner,
    )
    restore = _install_signal_handlers(stop) if install_signal_handlers else (lambda: None)
    log.info("scheduler starting as %s (tick %ss)", scheduler.lock.owner, tick_seconds)
    try:
        while not stop.is_set():
            try:
                scheduler.tick()
            except Exception:  # noqa: BLE001 - never let one bad tick end the loop
                log.exception("scheduler tick failed")
            stop.wait(tick_seconds)
    finally:
        scheduler.shutdown()
        restore()
        log.info("scheduler stopped")


def run_due_once(
    session_factory: SessionFactory,
    now: datetime | None = None,
    *,
    settings: Settings | None = None,
    notifier: Notifier | None = None,
    client_factory: ClientFactory | None = None,
    healthcheck_transport: httpx.BaseTransport | None = None,
    owner: str | None = None,
) -> CycleResult:
    """A single cycle under the scheduler lock (no registry sync, no heartbeat row).

    With ``now`` every run in the cycle uses that time; otherwise the real clock.
    """
    fixed = ensure_utc_naive(now) if now is not None else None
    clock: Clock = (lambda: fixed) if fixed is not None else now_utc
    lock = SchedulerLock(session_factory, owner)
    start = clock()
    if not lock.acquire(start):
        return CycleResult(started_at=start, lock_holder=lock.holder(start) or "another process")

    def interrupt() -> str | None:
        return None if lock.acquire(clock()) else "scheduler lock lost"

    try:
        return run_cycle(
            session_factory,
            clock=clock,
            settings=settings,
            notifier=notifier,
            client_factory=client_factory,
            healthcheck_transport=healthcheck_transport,
            interrupt=interrupt,
        )
    finally:
        lock.release()


@dataclass
class LockedRun:
    outcome: RunOutcome | None = None
    lock_holder: str | None = None  # another process holds the scheduler lock; nothing ran


def run_source_once(
    session_factory: SessionFactory,
    source_key: str,
    trigger: str = "cli",
    now: datetime | None = None,
    *,
    settings: Settings | None = None,
    notifier: Notifier | None = None,
    client: PoliteClient | None = None,
    owner: str | None = None,
    heartbeat_interval_s: float | None = HEARTBEAT_INTERVAL_S,
) -> LockedRun:
    """``run_source`` under the scheduler lock (CLI ``run-source``), so it never overlaps a scheduler
    run of the same source; a background thread keeps the lock fresh during a long run.
    Errors from ``run_source`` (e.g. unknown source) propagate after the lock is released."""
    fixed = ensure_utc_naive(now) if now is not None else None
    clock: Clock = (lambda: fixed) if fixed is not None else now_utc
    lock = SchedulerLock(session_factory, owner)
    start = clock()
    if not lock.acquire(start):
        return LockedRun(lock_holder=lock.holder(start) or "another process")
    heartbeat = _HeartbeatThread(lambda: lock.acquire(clock()), heartbeat_interval_s) if heartbeat_interval_s else None
    if heartbeat is not None:
        heartbeat.start()
    try:
        outcome = run_source(
            session_factory, source_key, trigger, now=fixed, client=client, settings=settings, notifier=notifier
        )
        if not isinstance(outcome, RunOutcome):
            raise TypeError(f"run_source returned {type(outcome).__name__}")
        return LockedRun(outcome=outcome)
    finally:
        if heartbeat is not None:
            heartbeat.stop()
        lock.release()


def check_stale_once(
    session_factory: SessionFactory,
    now: datetime | None = None,
    *,
    notifier: Notifier | None = None,
    settings: Settings | None = None,
) -> str:
    """Staleness check with alert fire/resolve; returns the CLI text."""
    stale = check_stale(
        session_factory, ensure_utc_naive(now) if now is not None else None, notifier=notifier, settings=settings
    )
    if not stale:
        return "no stale sources"
    return "\n".join(
        f"stale: {s.source_key} last_ok={s.last_ok_at} age={s.age} threshold={s.threshold}" for s in stale
    )
