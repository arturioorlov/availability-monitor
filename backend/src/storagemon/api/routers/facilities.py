"""Facilities, listings and prices.

- ``GET /api/facilities`` / ``GET /api/facilities/{key}``: facility + operator + latest snapshot +
  listings with their current ``listing_state`` (joined with the state's last observation for
  total_count / capacity_lower_bound / raw_status / extra). Listings of all facilities are loaded
  in one query. The list hides inactive facilities unless ``include_inactive=true``; the detail
  endpoint returns any facility.
- ``GET /api/facilities/{key}/timeseries``: facility_snapshots in [from, to], oldest first.
- ``GET /api/listings/{id}/history``: observations in [from, to], oldest first.
- ``GET /api/prices``: listings with state (present only unless ``include_absent=true``) plus the
  latest ``price_changed`` event per listing.
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, inspect, select
from sqlalchemy.orm import Session

from storagemon.adapters.base import Category
from storagemon.api.deps import (
    DbSession,
    FromParam,
    KeysParam,
    ToParam,
    check_district_keys,
    facility_ids_for_keys,
    time_range,
)
from storagemon.api.queries import latest_snapshots, snapshot_anomaly, snapshot_meta
from storagemon.api.schemas import (
    FacilityOut,
    ListingHistoryOut,
    ListingOut,
    ListingStateOut,
    ObservationOut,
    OperatorOut,
    PriceChangeOut,
    PriceOut,
    SnapshotOut,
    TimeseriesOut,
    TimeseriesPointOut,
)
from storagemon.db.models import (
    District,
    Event,
    Facility,
    FacilitySnapshotRow,
    Listing,
    ListingState,
    Observation,
    Operator,
)

router = APIRouter(tags=["facilities"])


def _columns(obj: Any) -> dict[str, Any]:
    return {attr.key: getattr(obj, attr.key) for attr in inspect(obj).mapper.column_attrs}


def _listing_out(listing: Listing, state: ListingState | None, last_obs: Observation | None) -> ListingOut:
    state_out = None
    if state is not None:
        state_out = ListingStateOut.model_validate(
            _columns(state)
            | {
                "total_count": last_obs.total_count if last_obs else None,
                "capacity_lower_bound": last_obs.capacity_lower_bound if last_obs else None,
                "raw_status": last_obs.raw_status if last_obs else None,
                "extra": last_obs.extra if last_obs else None,
            }
        )
    return ListingOut.model_validate(_columns(listing) | {"state": state_out})


def _listing_sort_key(item: ListingOut) -> tuple[Any, ...]:
    return (item.size_m2 is None, item.size_m2 or 0.0, item.name, item.id)


def _listings_by_facility(session: Session, facility_ids: Collection[int] | None) -> dict[int, list[ListingOut]]:
    stmt = (
        select(Listing, ListingState, Observation)
        .outerjoin(ListingState, ListingState.listing_id == Listing.id)
        .outerjoin(Observation, Observation.id == ListingState.last_observation_id)
    )
    if facility_ids is not None:
        stmt = stmt.where(Listing.facility_id.in_(list(facility_ids)))
    grouped: dict[int, list[ListingOut]] = {}
    for listing, state, obs in session.execute(stmt).tuples():
        grouped.setdefault(listing.facility_id, []).append(_listing_out(listing, state, obs))
    for items in grouped.values():
        items.sort(key=_listing_sort_key)
    return grouped


def _snapshot_out(row: FacilitySnapshotRow | None) -> SnapshotOut | None:
    if row is None:
        return None
    return SnapshotOut.model_validate(
        _columns(row) | {"anomaly": snapshot_anomaly(row.meta), "meta": snapshot_meta(row.meta)}
    )


def _facilities_out(session: Session, rows: list[tuple[Facility, Operator]]) -> list[FacilityOut]:
    ids = [facility.id for facility, _ in rows]
    snapshots = latest_snapshots(session, ids)
    listings = _listings_by_facility(session, ids)
    return [
        FacilityOut.model_validate(
            _columns(facility)
            | {
                "operator": OperatorOut.model_validate(operator),
                "latest_snapshot": _snapshot_out(snapshots.get(facility.id)),
                "listings": listings.get(facility.id, []),
            }
        )
        for facility, operator in rows
    ]


def _facility_or_404(session: Session, key: str) -> Facility:
    facility = session.scalar(select(Facility).where(Facility.key == key))
    if facility is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown facility {key!r}")
    return facility


@router.get("/facilities", response_model=list[FacilityOut])
def list_facilities(
    session: DbSession, district: KeysParam = None, include_inactive: bool = False
) -> list[FacilityOut]:
    districts = check_district_keys(session, district)
    stmt = select(Facility, Operator).join(Operator, Operator.id == Facility.operator_id).order_by(Facility.name)
    if not include_inactive:
        stmt = stmt.where(Facility.active.is_(True))
    if districts:
        stmt = stmt.where(Facility.district_key.in_(districts))
    return _facilities_out(session, list(session.execute(stmt).tuples()))


@router.get("/facilities/{key}", response_model=FacilityOut)
def get_facility(key: str, session: DbSession) -> FacilityOut:
    facility = _facility_or_404(session, key)
    operator = session.get(Operator, facility.operator_id)
    assert operator is not None
    return _facilities_out(session, [(facility, operator)])[0]


@router.get("/facilities/{key}/timeseries", response_model=TimeseriesOut)
def facility_timeseries(key: str, session: DbSession, from_: FromParam = None, to: ToParam = None) -> TimeseriesOut:
    start, end = time_range(from_, to)
    facility = _facility_or_404(session, key)
    stmt = select(FacilitySnapshotRow).where(FacilitySnapshotRow.facility_id == facility.id)
    if start is not None:
        stmt = stmt.where(FacilitySnapshotRow.observed_at >= start)
    if end is not None:
        stmt = stmt.where(FacilitySnapshotRow.observed_at <= end)
    rows = session.scalars(stmt.order_by(FacilitySnapshotRow.observed_at, FacilitySnapshotRow.id))
    points = [
        TimeseriesPointOut.model_validate(_columns(row) | {"anomaly": snapshot_anomaly(row.meta)}) for row in rows
    ]
    return TimeseriesOut(facility_key=facility.key, points=points)


@router.get("/listings/{listing_id}/history", response_model=ListingHistoryOut)
def listing_history(
    listing_id: int, session: DbSession, from_: FromParam = None, to: ToParam = None
) -> ListingHistoryOut:
    start, end = time_range(from_, to)
    row = session.execute(
        select(Listing, ListingState, Observation, Facility.key)
        .join(Facility, Facility.id == Listing.facility_id)
        .outerjoin(ListingState, ListingState.listing_id == Listing.id)
        .outerjoin(Observation, Observation.id == ListingState.last_observation_id)
        .where(Listing.id == listing_id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown listing {listing_id}")
    listing, state, last_obs, facility_key = row
    stmt = select(Observation).where(Observation.listing_id == listing_id)
    if start is not None:
        stmt = stmt.where(Observation.observed_at >= start)
    if end is not None:
        stmt = stmt.where(Observation.observed_at <= end)
    observations = [
        ObservationOut.model_validate(obs)
        for obs in session.scalars(stmt.order_by(Observation.observed_at, Observation.id))
    ]
    return ListingHistoryOut(
        facility_key=facility_key, listing=_listing_out(listing, state, last_obs), observations=observations
    )


def _price_change(event: Event | None) -> PriceChangeOut | None:
    if event is None:
        return None
    old = event.old_value if isinstance(event.old_value, dict) else {}
    new = event.new_value if isinstance(event.new_value, dict) else {}
    return PriceChangeOut(
        event_id=event.id,
        detected_at=event.detected_at,
        old_price_nok=old.get("price_nok"),
        new_price_nok=new.get("price_nok"),
        delta=new.get("delta"),
        pct=new.get("pct"),
    )


@router.get("/prices", response_model=list[PriceOut])
def prices(
    session: DbSession,
    facility: KeysParam = None,
    district: KeysParam = None,
    category: Annotated[list[Category] | None, Query()] = None,
    include_absent: bool = False,
) -> list[PriceOut]:
    facility_ids = facility_ids_for_keys(session, facility)
    districts = check_district_keys(session, district)
    last_change = (
        select(Event.listing_id, func.max(Event.id).label("event_id"))
        .where(Event.type == "price_changed", Event.listing_id.is_not(None))
        .group_by(Event.listing_id)
        .subquery()
    )
    stmt = (
        select(Listing, ListingState, Facility, District.sort_order, Event)
        .join(ListingState, ListingState.listing_id == Listing.id)
        .join(Facility, Facility.id == Listing.facility_id)
        .join(District, District.key == Facility.district_key)
        .outerjoin(last_change, last_change.c.listing_id == Listing.id)
        .outerjoin(Event, Event.id == last_change.c.event_id)
    )
    if facility_ids is not None:
        stmt = stmt.where(Listing.facility_id.in_(facility_ids))
    if districts:
        stmt = stmt.where(Facility.district_key.in_(districts))
    if category:
        stmt = stmt.where(Listing.category.in_(category))
    if not include_absent:
        stmt = stmt.where(ListingState.present.is_(True))

    rows = sorted(
        session.execute(stmt).tuples(),
        key=lambda r: (r[3], r[2].name, r[0].size_m2 is None, r[0].size_m2 or 0.0, r[0].name, r[0].id),
    )
    out: list[PriceOut] = []
    for listing, state, fac, _sort_order, event in rows:
        per_m2 = None
        if state.price_nok is not None and listing.size_m2:
            per_m2 = round(state.price_nok / listing.size_m2, 1)
        out.append(
            PriceOut(
                facility_key=fac.key,
                facility_name=fac.name,
                district_key=fac.district_key,
                listing_id=listing.id,
                external_id=listing.external_id,
                name=listing.name,
                granularity=listing.granularity,
                category=listing.category,
                size_m2=listing.size_m2,
                volume_m3=listing.volume_m3,
                present=state.present,
                status=state.status,
                available=state.available,
                available_count=state.available_count,
                price_nok=state.price_nok,
                promo_price_nok=state.promo_price_nok,
                promo_text=state.promo_text,
                price_per_m2_nok=per_m2,
                last_seen_at=state.last_seen_at,
                last_price_change=_price_change(event),
            )
        )
    return out
