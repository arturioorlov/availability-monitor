"""Alert decisions (spec §8): per-run failure/anomaly/recovery and per-cycle staleness.

Fingerprints: ``run_failed:<source_key>``, ``anomaly:<facility_key>``, ``stale:<source_key>``,
``missing_facility:<facility_key>``.

Additions to the spec wording:
- ``anomaly:<facility>`` is resolved only by a snapshot with >= 1 listing and no anomaly condition.
  An accepted 0-listing condition stops holding on the next run (nothing is present any more), but
  the source still returns nothing, so the alert stays open instead of announcing a false recovery.
- ``missing_facility:<facility>``: an active facility of the source that the adapter did not return
  in ``MISSING_RUNS_BEFORE_ALERT`` consecutive processed runs (the run is only ``partial`` and the
  facility's listing state would stay frozen silently); resolved when the facility is reported again.

Staleness threshold = max(3 x current interval, 6 h) + the source's daily quiet-hours length.
The quiet-hours term is an addition to the spec wording: without it every source with 23-06
quiet hours and a <= 2 h interval would be reported stale each night.
A source that never had an ok/partial run is measured from its first run; with no runs at all
it is not reported.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from storagemon.alerts import AlertAction, AlertManager, Notifier
from storagemon.config import Settings
from storagemon.db.models import Facility, FacilitySnapshotRow, ScrapeRun, Source
from storagemon.db.session import SessionFactory
from storagemon.ingest import IngestResult
from storagemon.timeutil import in_peak_window, now_utc, quiet_hours_length

FAILED_STATUSES = ("failed", "blocked")
FRESH_STATUSES = ("ok", "partial")
PROCESSED_STATUSES = ("ok", "partial", "anomaly")
FAILED_RUNS_BEFORE_ALERT = 2
MISSING_RUNS_BEFORE_ALERT = 2
MIN_STALE = timedelta(hours=6)


def consecutive_failures(session: Session, source_key: str, limit: int = 50) -> int:
    """Number of most recent finished runs of the source with status failed/blocked."""
    statuses = session.scalars(
        select(ScrapeRun.status)
        .where(ScrapeRun.source_key == source_key, ScrapeRun.status != "running")
        .order_by(ScrapeRun.started_at.desc(), ScrapeRun.id.desc())
        .limit(limit)
    ).all()
    count = 0
    for status in statuses:
        if status not in FAILED_STATUSES:
            break
        count += 1
    return count


def run_alert_actions(session: Session, run: ScrapeRun, ingest: IngestResult | None) -> list[AlertAction]:
    """Alerts to fire/resolve after a finished run (the run row must already be committed)."""
    actions: list[AlertAction] = []
    fp_failed = f"run_failed:{run.source_key}"
    if run.status in FAILED_STATUSES:
        failures = consecutive_failures(session, run.source_key)
        if run.status == "blocked" or failures >= FAILED_RUNS_BEFORE_ALERT:
            actions.append(
                AlertAction(
                    "fire",
                    fp_failed,
                    "run_failed",
                    f"source {run.source_key}: run {run.id} {run.status} "
                    f"({failures} consecutive): {run.error_text or 'no error text'}",
                )
            )
        return actions

    actions.append(AlertAction("resolve", fp_failed, "run_failed", f"source {run.source_key}: run {run.id} {run.status}"))
    for fac in ingest.facilities if ingest else []:
        if fac.skipped_reason:
            continue
        actions.append(
            AlertAction("resolve", f"missing_facility:{fac.facility_key}", "missing_facility",
                        f"facility {fac.facility_key}: reported by source {run.source_key} again")
        )
        fp = f"anomaly:{fac.facility_key}"
        if fac.anomaly_reason:
            state = "accepted as real after 3 consecutive runs" if fac.anomaly_accepted else "events skipped"
            actions.append(
                AlertAction("fire", fp, "anomaly", f"facility {fac.facility_key}: {fac.anomaly_reason} ({state})")
            )
        elif fac.listings_count > 0:
            actions.append(AlertAction("resolve", fp, "anomaly", f"facility {fac.facility_key}: snapshot normal again"))
    for key in ingest.missing_facilities if ingest else []:
        streak = missing_facility_runs(session, run.source_key, key)
        if streak >= MISSING_RUNS_BEFORE_ALERT:
            actions.append(
                AlertAction(
                    "fire",
                    f"missing_facility:{key}",
                    "missing_facility",
                    f"facility {key}: not returned by source {run.source_key} in {streak} consecutive runs; "
                    "its listing state is frozen at the last snapshot",
                )
            )
    return actions


def missing_facility_runs(session: Session, source_key: str, facility_key: str, limit: int = 20) -> int:
    """Most recent consecutive ok/partial/anomaly runs of the source without a snapshot of the facility
    (failed/blocked runs are skipped: they say nothing about the facility)."""
    run_ids = session.scalars(
        select(ScrapeRun.id)
        .where(ScrapeRun.source_key == source_key, ScrapeRun.status.in_(PROCESSED_STATUSES))
        .order_by(ScrapeRun.started_at.desc(), ScrapeRun.id.desc())
        .limit(limit)
    ).all()
    reported = set(
        session.scalars(
            select(FacilitySnapshotRow.run_id)
            .join(Facility, Facility.id == FacilitySnapshotRow.facility_id)
            .where(Facility.key == facility_key, FacilitySnapshotRow.run_id.in_(run_ids))
        )
    ) if run_ids else set()
    streak = 0
    for run_id in run_ids:
        if run_id in reported:
            break
        streak += 1
    return streak


@dataclass
class StaleSource:
    source_key: str
    last_ok_at: datetime | None
    threshold: timedelta
    age: timedelta


def current_interval_min(source: Source, now: datetime) -> int:
    return source.peak_interval_min if in_peak_window(now) else source.base_interval_min


def stale_threshold(source: Source, now: datetime) -> timedelta:
    base = max(timedelta(minutes=3 * current_interval_min(source, now)), MIN_STALE)
    return base + timedelta(hours=quiet_hours_length(source.quiet_start_hour, source.quiet_end_hour))


def find_stale_sources(session: Session, now: datetime | None = None) -> tuple[list[StaleSource], list[str]]:
    """Return (stale sources, keys of enabled sources that are fresh)."""
    now = now or now_utc()
    stale: list[StaleSource] = []
    fresh: list[str] = []
    for source in session.scalars(select(Source).where(Source.enabled.is_(True)).order_by(Source.key)):
        last_ok = session.scalar(
            select(ScrapeRun.started_at)
            .where(ScrapeRun.source_key == source.key, ScrapeRun.status.in_(FRESH_STATUSES))
            .order_by(ScrapeRun.started_at.desc())
            .limit(1)
        )
        reference = last_ok or session.scalar(
            select(ScrapeRun.started_at)
            .where(ScrapeRun.source_key == source.key)
            .order_by(ScrapeRun.started_at.asc())
            .limit(1)
        )
        if reference is None:
            continue
        threshold = stale_threshold(source, now)
        age = now - reference
        if age > threshold:
            stale.append(StaleSource(source.key, last_ok, threshold, age))
        else:
            fresh.append(source.key)
    return stale, fresh


def staleness_actions(session: Session, now: datetime | None = None) -> list[AlertAction]:
    return _stale_actions(*find_stale_sources(session, now))


def _stale_actions(stale: list[StaleSource], fresh: list[str]) -> list[AlertAction]:
    actions = [
        AlertAction(
            "fire",
            f"stale:{s.source_key}",
            "stale",
            f"source {s.source_key}: no ok/partial run for {s.age.total_seconds() / 3600:.1f} h "
            f"(threshold {s.threshold.total_seconds() / 3600:.1f} h; last ok {s.last_ok_at or 'never'})",
        )
        for s in stale
    ]
    actions += [AlertAction("resolve", f"stale:{key}", "stale", f"source {key}: fresh again") for key in fresh]
    return actions


def check_stale(
    session_factory: SessionFactory,
    now: datetime | None = None,
    *,
    notifier: Notifier | None = None,
    settings: Settings | None = None,
) -> list[StaleSource]:
    """Evaluate staleness, fire/resolve ``stale:*`` alerts, return the stale sources."""
    now = now or now_utc()
    with session_factory() as session:
        stale, fresh = find_stale_sources(session, now)
    actions = _stale_actions(stale, fresh)
    AlertManager(session_factory, notifier=notifier, settings=settings).apply(actions, now)
    return stale
