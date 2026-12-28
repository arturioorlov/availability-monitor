"""``GET/POST /api/manual-observations`` (calls, e-mails, visits for facilities without online data).

GET: newest ``observed_on`` first, filters ``facility``/``district`` (repeatable) and an inclusive
``from``/``to`` date range on ``observed_on``, offset pagination.
POST: 201 with the stored row; an unknown ``facility_key`` is a 422 validation error on that field.
``observed_on`` defaults to today in Europe/Oslo.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select

from storagemon.api.deps import DbSession, KeysParam, Now, check_district_keys, facility_ids_for_keys
from storagemon.api.schemas import ManualObservationIn, ManualObservationOut, Page
from storagemon.db.models import Facility, ManualObservation
from storagemon.timeutil import to_oslo

router = APIRouter(tags=["manual"])

DEFAULT_LIMIT = 100
MAX_LIMIT = 1000


def _out(row: ManualObservation, facility: Facility) -> ManualObservationOut:
    return ManualObservationOut(
        id=row.id,
        facility_key=facility.key,
        facility_name=facility.name,
        observed_on=row.observed_on,
        method=row.method,
        summary=row.summary,
        availability_text=row.availability_text,
        prices=row.prices,
        capacity_units=row.capacity_units,
        capacity_m2=row.capacity_m2,
        notes=row.notes,
        created_at=row.created_at,
    )


@router.get("/manual-observations", response_model=Page[ManualObservationOut])
def list_manual_observations(
    session: DbSession,
    facility: KeysParam = None,
    district: KeysParam = None,
    from_: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Page[ManualObservationOut]:
    facility_ids = facility_ids_for_keys(session, facility)
    districts = check_district_keys(session, district)
    conditions = []
    if facility_ids is not None:
        conditions.append(ManualObservation.facility_id.in_(facility_ids))
    if districts:
        conditions.append(Facility.district_key.in_(districts))
    if from_ is not None:
        conditions.append(ManualObservation.observed_on >= from_)
    if to is not None:
        conditions.append(ManualObservation.observed_on <= to)
    base = select(ManualObservation, Facility).join(Facility, Facility.id == ManualObservation.facility_id)
    total = session.scalar(
        select(func.count())
        .select_from(ManualObservation)
        .join(Facility, Facility.id == ManualObservation.facility_id)
        .where(*conditions)
    ) or 0
    rows = session.execute(
        base.where(*conditions)
        .order_by(ManualObservation.observed_on.desc(), ManualObservation.id.desc())
        .limit(limit)
        .offset(offset)
    ).tuples()
    return Page[ManualObservationOut](
        total=total, limit=limit, offset=offset, items=[_out(row, fac) for row, fac in rows]
    )


@router.post("/manual-observations", response_model=ManualObservationOut, status_code=status.HTTP_201_CREATED)
def create_manual_observation(body: ManualObservationIn, session: DbSession, now: Now) -> ManualObservationOut:
    facility = session.scalar(select(Facility).where(Facility.key == body.facility_key))
    if facility is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=[
                {
                    "type": "value_error",
                    "loc": ["body", "facility_key"],
                    "msg": f"unknown facility {body.facility_key!r}",
                    "input": body.facility_key,
                }
            ],
        )
    row = ManualObservation(
        facility_id=facility.id,
        observed_on=body.observed_on or to_oslo(now).date(),
        method=body.method,
        summary=body.summary,
        availability_text=body.availability_text,
        prices=body.prices,
        capacity_units=body.capacity_units,
        capacity_m2=body.capacity_m2,
        notes=body.notes,
        created_at=now,
    )
    session.add(row)
    session.commit()
    return _out(row, facility)
