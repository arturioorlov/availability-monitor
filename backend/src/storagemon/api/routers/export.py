"""``GET /api/export/observations.csv?from=&to=&facility=`` — streaming CSV of observations.

Rows are read in keyset-paginated chunks (``observations.id > last_id``) by a session the generator
owns, so no long-lived server-side cursor or request-scoped session is held while the client reads.
Filters are validated before streaming starts (unknown facility -> 404, bad time -> 422).
Timestamps are Europe/Oslo ISO 8601, booleans ``true``/``false``, NULL is an empty cell, ``extra``
is compact JSON. UTF-8 without BOM, comma separated, ordered by observation id (chronological).
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Iterator
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from sqlalchemy import Select, select

from storagemon.api.deps import (
    AppSessionFactory,
    DbSession,
    FromParam,
    KeysParam,
    ToParam,
    facility_ids_for_keys,
    time_range,
)
from storagemon.db.models import Facility, Listing, Observation
from storagemon.db.session import SessionFactory
from storagemon.timeutil import to_oslo

router = APIRouter(tags=["export"])

CHUNK_SIZE = 2000

COLUMNS: tuple[tuple[str, Any], ...] = (
    ("observation_id", Observation.id),
    ("observed_at", Observation.observed_at),
    ("run_id", Observation.run_id),
    ("facility_key", Facility.key),
    ("district_key", Facility.district_key),
    ("listing_id", Observation.listing_id),
    ("external_id", Listing.external_id),
    ("listing_name", Listing.name),
    ("granularity", Listing.granularity),
    ("category", Listing.category),
    ("size_m2", Listing.size_m2),
    ("volume_m3", Listing.volume_m3),
    ("status", Observation.status),
    ("available", Observation.available),
    ("available_count", Observation.available_count),
    ("total_count", Observation.total_count),
    ("capacity_lower_bound", Observation.capacity_lower_bound),
    ("price_nok", Observation.price_nok),
    ("promo_price_nok", Observation.promo_price_nok),
    ("promo_text", Observation.promo_text),
    ("available_from", Observation.available_from),
    ("raw_status", Observation.raw_status),
    ("extra", Observation.extra),
)
HEADER = [name for name, _ in COLUMNS]


def _cell(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, datetime):
        return to_oslo(value).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True) if value else ""
    return value


def _stream_rows(session_factory: SessionFactory, stmt: Select[Any]) -> Iterator[str]:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")

    def drain() -> str:
        data = buffer.getvalue()
        buffer.seek(0)
        buffer.truncate(0)
        return data

    writer.writerow(HEADER)
    yield drain()
    last_id = 0
    with session_factory() as session:
        while True:
            page = stmt.where(Observation.id > last_id).order_by(Observation.id).limit(CHUNK_SIZE)
            chunk = session.execute(page).all()
            if not chunk:
                break
            for row in chunk:
                writer.writerow([_cell(value) for value in row])
            last_id = chunk[-1][0]
            yield drain()
            if len(chunk) < CHUNK_SIZE:
                break


@router.get(
    "/export/observations.csv",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/csv": {}}, "description": "CSV stream"}},
)
def export_observations(
    session: DbSession,
    session_factory: AppSessionFactory,
    from_: FromParam = None,
    to: ToParam = None,
    facility: KeysParam = None,
) -> StreamingResponse:
    start, end = time_range(from_, to)
    facility_ids = facility_ids_for_keys(session, facility)
    stmt = (
        select(*(column for _, column in COLUMNS))
        .select_from(Observation)
        .join(Listing, Listing.id == Observation.listing_id)
        .join(Facility, Facility.id == Listing.facility_id)
    )
    if start is not None:
        stmt = stmt.where(Observation.observed_at >= start)
    if end is not None:
        stmt = stmt.where(Observation.observed_at <= end)
    if facility_ids is not None:
        stmt = stmt.where(Listing.facility_id.in_(facility_ids))
    session.close()  # validation done; the stream uses its own session
    return StreamingResponse(
        _stream_rows(session_factory, stmt),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="observations.csv"'},
    )
