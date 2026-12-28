"""Sources and scrape runs.

- ``GET /api/sources``: config + health (last run, last ok/partial run, consecutive failures,
  pending manual request) and the scheduler's due decision (``storagemon.scheduler.evaluate_due``
  fed from set-based queries; disabled sources have none). Fixed number of queries.
- ``GET /api/runs``: newest first, filters ``source``/``status``, offset pagination.
- ``POST /api/sources/{key}/run``: appends the key to ``app_kv['run_requests']`` (a JSON list of
  source keys the scheduler picks up on its next tick) and returns 202. A key that is already
  pending is not added twice (``queued=false``); a disabled source gives 409 because the scheduler
  drops requests for disabled sources. The read-modify-write happens in one transaction with
  ``SELECT ... FOR UPDATE`` on MariaDB (the scheduler removes entries by compare-and-set on
  ``updated_at``, which every append bumps); a concurrent first insert is retried once.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from storagemon.api.deps import DbSession, Now
from storagemon.api.queries import (
    RUN_REQUESTS_KEY,
    consecutive_failure_counts,
    last_ok_times,
    latest_runs,
    pending_run_requests,
    run_request_keys,
)
from storagemon.api.schemas import Page, RunOut, RunRequestOut, RunStatus, RunSummaryOut, SourceOut
from storagemon.checks import current_interval_min
from storagemon.db.models import AppKV, Facility, ScrapeRun, Source

router = APIRouter(tags=["sources"])

DEFAULT_LIMIT = 50
MAX_LIMIT = 500


@router.get("/sources", response_model=list[SourceOut])
def list_sources(session: DbSession, now: Now) -> list[SourceOut]:
    from storagemon.scheduler import evaluate_due  # lazy: see storagemon.api.queries

    facility_keys: dict[str, list[str]] = {}
    for source_key, key in session.execute(
        select(Facility.source_key, Facility.key).where(Facility.source_key.is_not(None)).order_by(Facility.key)
    ).tuples():
        facility_keys.setdefault(source_key, []).append(key)
    runs = latest_runs(session)
    finished = latest_runs(session, include_running=False)
    last_ok = last_ok_times(session)
    failures = consecutive_failure_counts(session)
    requested = set(pending_run_requests(session))

    out: list[SourceOut] = []
    for source in session.scalars(select(Source).order_by(Source.key)):
        run = runs.get(source.key)
        fails = failures.get(source.key, 0)
        decision = None
        if source.enabled:
            latest_status = finished[source.key].status if source.key in finished else None
            decision = evaluate_due(
                source,
                now,
                last_started_at=run.started_at if run else None,
                latest_status=latest_status,
                consecutive_failed=fails if latest_status == "failed" else 0,
            )
        out.append(
            SourceOut(
                key=source.key,
                adapter=source.adapter,
                enabled=source.enabled,
                base_interval_min=source.base_interval_min,
                peak_interval_min=source.peak_interval_min,
                current_interval_min=current_interval_min(source, now),
                quiet_start_hour=source.quiet_start_hour,
                quiet_end_hour=source.quiet_end_hour,
                params=source.params or {},
                notes=source.notes,
                facility_keys=facility_keys.get(source.key, []),
                last_run=RunSummaryOut.model_validate(run) if run else None,
                last_ok_at=last_ok.get(source.key),
                consecutive_failures=fails,
                next_due_at=decision.next_due_at if decision else None,
                due_now=decision.due if decision else False,
                due_reason=decision.reason if decision else None,
                run_requested=source.key in requested,
            )
        )
    return out


def _duration_s(run: ScrapeRun) -> float | None:
    if run.finished_at is None:
        return None
    return round((run.finished_at - run.started_at).total_seconds(), 3)


@router.get("/runs", response_model=Page[RunOut])
def list_runs(
    session: DbSession,
    source: Annotated[list[str] | None, Query()] = None,
    status_: Annotated[list[RunStatus] | None, Query(alias="status")] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Page[RunOut]:
    conditions = []
    if source:
        known = set(session.scalars(select(Source.key).where(Source.key.in_(source))))
        for key in source:
            if key not in known:
                raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown source {key!r}")
        conditions.append(ScrapeRun.source_key.in_(source))
    if status_:
        conditions.append(ScrapeRun.status.in_(status_))
    total = session.scalar(select(func.count()).select_from(ScrapeRun).where(*conditions)) or 0
    rows = session.scalars(
        select(ScrapeRun)
        .where(*conditions)
        .order_by(ScrapeRun.started_at.desc(), ScrapeRun.id.desc())
        .limit(limit)
        .offset(offset)
    )
    items = [RunOut.model_validate(run).model_copy(update={"duration_s": _duration_s(run)}) for run in rows]
    return Page[RunOut](total=total, limit=limit, offset=offset, items=items)


def _enqueue(session: Session, source_key: str, now: datetime) -> tuple[bool, list[str]]:
    row = session.scalar(select(AppKV).where(AppKV.key == RUN_REQUESTS_KEY).with_for_update())
    current = row.value if row is not None and isinstance(row.value, list) else []
    pending = run_request_keys(current)
    if source_key in pending:
        return False, pending
    if row is None:
        session.add(AppKV(key=RUN_REQUESTS_KEY, value=[source_key], updated_at=now))
    else:
        row.value = [*current, source_key]
        # always move updated_at forward: the scheduler's compare-and-set relies on it changing
        row.updated_at = max(now, row.updated_at + timedelta(microseconds=1))
    session.commit()
    return True, [*pending, source_key]


@router.post("/sources/{key}/run", response_model=RunRequestOut, status_code=status.HTTP_202_ACCEPTED)
def request_run(key: str, session: DbSession, now: Now) -> RunRequestOut:
    source = session.get(Source, key)
    if source is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown source {key!r}")
    if not source.enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, f"source {key!r} is disabled")
    try:
        queued, pending = _enqueue(session, key, now)
    except IntegrityError:  # another request inserted the row first
        session.rollback()
        queued, pending = _enqueue(session, key, now)
    detail = "run requested; the scheduler picks it up on its next tick" if queued else "run already requested"
    return RunRequestOut(source_key=key, queued=queued, detail=detail, pending=pending)
