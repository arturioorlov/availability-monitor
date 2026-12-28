"""``GET /api/districts`` and ``GET /api/overview`` (per district -> facilities with latest snapshot,
last run status of the facility's source and the event count of the last 7 days).

The overview runs a fixed number of queries regardless of the number of facilities.
Inactive facilities are left out unless ``include_inactive=true``.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter
from sqlalchemy import func, select

from storagemon.api.deps import DbSession, Now
from storagemon.api.queries import event_counts_since, latest_runs, latest_snapshots, snapshot_anomaly
from storagemon.api.schemas import DistrictOut, OverviewDistrictOut, OverviewFacilityOut, OverviewOut
from storagemon.db.models import District, Facility, Operator

router = APIRouter(tags=["overview"])

EVENTS_WINDOW = timedelta(days=7)


@router.get("/districts", response_model=list[DistrictOut])
def list_districts(session: DbSession) -> list[DistrictOut]:
    counts = dict(
        session.execute(
            select(Facility.district_key, func.count())
            .where(Facility.active.is_(True))
            .group_by(Facility.district_key)
        ).tuples().all()
    )
    return [
        DistrictOut(key=d.key, name_ru=d.name_ru, sort_order=d.sort_order, facilities_active=counts.get(d.key, 0))
        for d in session.scalars(select(District).order_by(District.sort_order, District.key))
    ]


@router.get("/overview", response_model=OverviewOut)
def overview(session: DbSession, now: Now, include_inactive: bool = False) -> OverviewOut:
    stmt = select(Facility, Operator).join(Operator, Operator.id == Facility.operator_id).order_by(Facility.name)
    if not include_inactive:
        stmt = stmt.where(Facility.active.is_(True))
    facilities = session.execute(stmt).tuples().all()
    snapshots = latest_snapshots(session)
    runs = latest_runs(session)
    events_7d = event_counts_since(session, now - EVENTS_WINDOW)

    by_district: dict[str, list[OverviewFacilityOut]] = {}
    for facility, operator in facilities:
        snap = snapshots.get(facility.id)
        run = runs.get(facility.source_key) if facility.source_key else None
        anomaly = snapshot_anomaly(snap.meta) if snap else None
        by_district.setdefault(facility.district_key, []).append(
            OverviewFacilityOut(
                key=facility.key,
                name=facility.name,
                operator_key=operator.key,
                operator_name=operator.name,
                source_key=facility.source_key,
                active=facility.active,
                lat=facility.lat,
                lon=facility.lon,
                last_snapshot_at=snap.observed_at if snap else None,
                listings_present=snap.listings_present if snap else None,
                listings_available=snap.listings_available if snap else None,
                units_available_sum=snap.units_available_sum if snap else None,
                snapshot_anomaly=anomaly.reason if anomaly else None,
                last_run_status=run.status if run else None,
                last_run_at=run.started_at if run else None,
                events_7d=events_7d.get(facility.id, 0),
            )
        )
    districts = [
        OverviewDistrictOut(
            key=d.key, name_ru=d.name_ru, sort_order=d.sort_order, facilities=by_district.get(d.key, [])
        )
        for d in session.scalars(select(District).order_by(District.sort_order, District.key))
    ]
    return OverviewOut(generated_at=now, districts=districts)
