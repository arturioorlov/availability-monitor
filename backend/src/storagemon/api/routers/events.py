"""``GET /api/events`` with filters and offset pagination, newest first.

``facility``, ``district``, ``type`` and ``severity`` may be repeated (``?type=a&type=b``);
unknown facility/district keys give 404, invalid type/severity values 422.
Timestamps inside ``old_value``/``new_value`` (keys ending in ``_at``/``_since``, stored by
``events.py`` as naive UTC ISO strings) are converted to Europe/Oslo like every other timestamp.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from storagemon.api.deps import (
    DbSession,
    FromParam,
    KeysParam,
    ToParam,
    check_district_keys,
    facility_ids_for_keys,
    time_range,
)
from storagemon.api.schemas import EventOut, EventType, Page, Severity
from storagemon.db.models import Event, Facility, Listing
from storagemon.timeutil import to_oslo

router = APIRouter(tags=["events"])

DEFAULT_LIMIT = 100
MAX_LIMIT = 1000
PAYLOAD_TIME_SUFFIXES = ("_at", "_since")


def localise_payload(value: Any) -> Any:
    """Copy of an event JSON payload with its naive-UTC timestamp strings converted to Oslo time."""
    if not isinstance(value, dict):
        return value
    out = dict(value)
    for key, raw in value.items():
        if not (isinstance(raw, str) and key.endswith(PAYLOAD_TIME_SUFFIXES) and "T" in raw):
            continue
        try:
            out[key] = to_oslo(datetime.fromisoformat(raw)).isoformat()
        except ValueError:
            continue
    return out


@router.get("/events", response_model=Page[EventOut])
def list_events(
    session: DbSession,
    from_: FromParam = None,
    to: ToParam = None,
    facility: KeysParam = None,
    district: KeysParam = None,
    type: Annotated[list[EventType] | None, Query()] = None,  # noqa: A002 - public query name
    severity: Annotated[list[Severity] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Page[EventOut]:
    start, end = time_range(from_, to)
    facility_ids = facility_ids_for_keys(session, facility)
    districts = check_district_keys(session, district)

    conditions = []
    if start is not None:
        conditions.append(Event.detected_at >= start)
    if end is not None:
        conditions.append(Event.detected_at <= end)
    if facility_ids is not None:
        conditions.append(Event.facility_id.in_(facility_ids))
    if districts:
        conditions.append(Facility.district_key.in_(districts))
    if type:
        conditions.append(Event.type.in_(type))
    if severity:
        conditions.append(Event.severity.in_(severity))

    total = session.scalar(
        select(func.count()).select_from(Event).join(Facility, Facility.id == Event.facility_id).where(*conditions)
    ) or 0
    rows = session.execute(
        select(Event, Facility.key, Facility.name, Facility.district_key, Listing.external_id, Listing.name)
        .join(Facility, Facility.id == Event.facility_id)
        .outerjoin(Listing, Listing.id == Event.listing_id)
        .where(*conditions)
        .order_by(Event.detected_at.desc(), Event.id.desc())
        .limit(limit)
        .offset(offset)
    ).tuples()
    items = [
        EventOut(
            id=event.id,
            detected_at=event.detected_at,
            run_id=event.run_id,
            type=event.type,
            severity=event.severity,
            message=event.message,
            old_value=localise_payload(event.old_value),
            new_value=localise_payload(event.new_value),
            facility_key=fac_key,
            facility_name=fac_name,
            district_key=district_key,
            listing_id=event.listing_id,
            listing_external_id=external_id,
            listing_name=listing_name,
        )
        for event, fac_key, fac_name, district_key, external_id, listing_name in rows
    ]
    return Page[EventOut](total=total, limit=limit, offset=offset, items=items)
