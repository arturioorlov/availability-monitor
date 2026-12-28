"""``GET /api/health`` (public): DB reachability, scheduler heartbeat age, last run status per source.

Status: ``ok`` (DB reachable and scheduler heartbeat younger than 5 min), ``degraded`` (DB ok,
heartbeat missing, stale, the scheduler reported ``state: stopped``, or its main loop reported no
progress for ``LOOP_STUCK_AFTER`` although the background heartbeat is fresh) or ``error`` (DB
unreachable, HTTP 503). The heartbeat time is ``app_kv.updated_at`` of ``scheduler_heartbeat``;
``progress_at`` in its value is written by the loop itself (missing in older heartbeats: ignored).
No error texts, params or other details are exposed.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from storagemon.api.deps import AppSessionFactory, Now
from storagemon.api.queries import HEARTBEAT_KEY, latest_runs
from storagemon.api.schemas import HealthOut, SourceHealthOut
from storagemon.db.models import AppKV, Source

log = logging.getLogger(__name__)

router = APIRouter(tags=["health"])

HEARTBEAT_STALE = timedelta(minutes=5)
LOOP_STUCK_AFTER = timedelta(hours=1)  # same value as storagemon.scheduler.LOOP_STUCK_AFTER


def _progress_at(value: object) -> datetime | None:
    raw = value.get("progress_at") if isinstance(value, dict) else None
    try:
        return datetime.fromisoformat(raw) if isinstance(raw, str) else None
    except ValueError:
        return None


@router.get("/health", response_model=HealthOut, responses={503: {"model": HealthOut}})
def health(session_factory: AppSessionFactory, now: Now) -> HealthOut | JSONResponse:
    try:
        with session_factory() as session:
            session.execute(text("SELECT 1"))
            heartbeat = session.get(AppKV, HEARTBEAT_KEY)
            runs = latest_runs(session)
            sources = [
                SourceHealthOut(
                    key=source.key,
                    enabled=source.enabled,
                    last_run_status=runs[source.key].status if source.key in runs else None,
                    last_run_at=runs[source.key].started_at if source.key in runs else None,
                )
                for source in session.scalars(select(Source).order_by(Source.key))
            ]
    except SQLAlchemyError as exc:
        log.warning("health check: database error: %s", type(exc).__name__)
        body = HealthOut(status="error", db_ok=False, checked_at=now)
        return JSONResponse(status_code=503, content=body.model_dump(mode="json"))

    heartbeat_at = heartbeat.updated_at if heartbeat is not None else None
    age = (now - heartbeat_at).total_seconds() if heartbeat_at is not None else None
    value = heartbeat.value if heartbeat is not None else None
    stopped = isinstance(value, dict) and value.get("state") == "stopped"
    progress_at = _progress_at(value)
    stuck = progress_at is not None and now - progress_at > LOOP_STUCK_AFTER
    alive = age is not None and age <= HEARTBEAT_STALE.total_seconds() and not stopped and not stuck
    return HealthOut(
        status="ok" if alive else "degraded",
        db_ok=True,
        checked_at=now,
        scheduler_alive=alive,
        scheduler_heartbeat_at=heartbeat_at,
        scheduler_heartbeat_age_s=None if age is None else round(age, 1),
        scheduler_progress_at=progress_at,
        sources=sources,
    )
