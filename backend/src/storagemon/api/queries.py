"""Set-based queries shared by routers (no per-facility / per-source round trips).

"Latest row per group" is resolved as max(timestamp) per group joined back to the table, then
max(id) to break ties; this uses the (facility_id, observed_at) and (source_key, started_at)
indexes on MariaDB.

``storagemon.scheduler`` is imported lazily (inside functions) so importing the API does not load
the scheduler/runner stack; tests rely on this to keep the real scheduler module out of
``tests/test_cli.py``, which fakes it.
"""

from __future__ import annotations

from collections.abc import Collection
from datetime import datetime
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from storagemon.api.schemas import AnomalyOut
from storagemon.db.models import AppKV, Event, FacilitySnapshotRow, ScrapeRun
from storagemon.ingest import ANOMALY_META_KEY

FAILED_STATUSES = ("failed", "blocked")
OK_STATUSES = ("ok", "partial")
RUN_REQUESTS_KEY = "run_requests"  # same app_kv keys as storagemon.scheduler
HEARTBEAT_KEY = "scheduler_heartbeat"


def latest_snapshots(session: Session, facility_ids: Collection[int] | None = None) -> dict[int, FacilitySnapshotRow]:
    """facility_id -> most recent facility_snapshots row."""
    fs = FacilitySnapshotRow
    latest_at = select(fs.facility_id, func.max(fs.observed_at).label("observed_at")).group_by(fs.facility_id)
    if facility_ids is not None:
        latest_at = latest_at.where(fs.facility_id.in_(list(facility_ids)))
    latest_at_sq = latest_at.subquery()
    latest_id = (
        select(func.max(fs.id).label("id"))
        .join(
            latest_at_sq,
            and_(fs.facility_id == latest_at_sq.c.facility_id, fs.observed_at == latest_at_sq.c.observed_at),
        )
        .group_by(fs.facility_id)
        .subquery()
    )
    rows = session.scalars(select(fs).join(latest_id, fs.id == latest_id.c.id))
    return {row.facility_id: row for row in rows}


def latest_runs(
    session: Session, source_keys: Collection[str] | None = None, *, include_running: bool = True
) -> dict[str, ScrapeRun]:
    """source_key -> most recent scrape_runs row (``include_running=False``: latest finished run)."""
    sr = ScrapeRun
    conditions = []
    if source_keys is not None:
        conditions.append(sr.source_key.in_(list(source_keys)))
    if not include_running:
        conditions.append(sr.status != "running")
    latest_at_sq = (
        select(sr.source_key, func.max(sr.started_at).label("started_at"))
        .where(*conditions)
        .group_by(sr.source_key)
        .subquery()
    )
    latest_id = (
        select(func.max(sr.id).label("id"))
        .join(
            latest_at_sq,
            and_(sr.source_key == latest_at_sq.c.source_key, sr.started_at == latest_at_sq.c.started_at),
        )
        .where(*conditions)
        .group_by(sr.source_key)
        .subquery()
    )
    rows = session.scalars(select(sr).join(latest_id, sr.id == latest_id.c.id))
    return {row.source_key: row for row in rows}


def last_ok_times(session: Session) -> dict[str, datetime]:
    """source_key -> started_at of the latest ok/partial run (the staleness reference)."""
    rows = session.execute(
        select(ScrapeRun.source_key, func.max(ScrapeRun.started_at))
        .where(ScrapeRun.status.in_(OK_STATUSES))
        .group_by(ScrapeRun.source_key)
    ).tuples()
    return dict(rows.all())


def consecutive_failure_counts(session: Session) -> dict[str, int]:
    """source_key -> failed/blocked runs since the latest finished non-failed run.

    Set-based equivalent of ``storagemon.checks.consecutive_failures`` (``running`` rows ignored).
    """
    sr = ScrapeRun
    last_good = (
        select(sr.source_key, func.max(sr.started_at).label("started_at"))
        .where(sr.status.not_in((*FAILED_STATUSES, "running")))
        .group_by(sr.source_key)
        .subquery()
    )
    rows = session.execute(
        select(sr.source_key, func.count())
        .outerjoin(last_good, last_good.c.source_key == sr.source_key)
        .where(
            sr.status.in_(FAILED_STATUSES),
            or_(last_good.c.started_at.is_(None), sr.started_at > last_good.c.started_at),
        )
        .group_by(sr.source_key)
    ).tuples()
    return dict(rows.all())


def event_counts_since(session: Session, since: datetime) -> dict[int, int]:
    rows = session.execute(
        select(Event.facility_id, func.count()).where(Event.detected_at >= since).group_by(Event.facility_id)
    ).tuples()
    return dict(rows.all())


def snapshot_anomaly(meta: dict[str, Any] | None) -> AnomalyOut | None:
    info = (meta or {}).get(ANOMALY_META_KEY)
    if not isinstance(info, dict) or not info.get("reason"):
        return None
    return AnomalyOut(reason=str(info["reason"]), accepted=bool(info.get("accepted")))


def snapshot_meta(meta: dict[str, Any] | None) -> dict[str, Any]:
    """Adapter meta without the ingest's internal anomaly bookkeeping."""
    return {k: v for k, v in (meta or {}).items() if k != ANOMALY_META_KEY}


def run_request_keys(value: Any) -> list[str]:
    """Distinct source keys in ``app_kv['run_requests']``, read like the scheduler reads them."""
    from storagemon.scheduler import request_source_key

    if not isinstance(value, list):
        return []
    keys: list[str] = []
    for item in value:
        key = request_source_key(item)
        if key is not None and key not in keys:
            keys.append(key)
    return keys


def pending_run_requests(session: Session) -> list[str]:
    row = session.get(AppKV, RUN_REQUESTS_KEY)
    return run_request_keys(row.value if row else None)
