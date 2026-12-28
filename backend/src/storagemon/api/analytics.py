"""Analytics for the dashboard (dashboard spec §5.2): KPI summary, per-district time series, price
per m² by size bucket. SQL is portable between MariaDB 10.11 and SQLite (window functions, CASE,
plus two tiny dialect-specific constructs below) and runs a fixed number of queries.

Shared rules:
- Only active facilities count.
- "Held back" snapshots (an anomaly the ingest guard did not accept, ``meta["_anomaly"]``) are
  ignored: candidates are snapshots of runs with status ``anomaly`` (the runner sets that status
  whenever a facility result was held back), verified against their meta in Python.
- A facility's value is its latest usable snapshot *as of* a point in time, carried forward for at
  most ``max(3 x source base interval, 6 h)`` (the staleness rule of backend spec §8), so weekly
  and 12-hourly sources do not make district sums saw-tooth between their runs.
- Facility state: ``available`` (latest snapshot has >= 1 available listing), ``sold_out`` (0
  available and the facility exposes availability: ``units_available_sum`` not null or any of its
  listings has a known ``available`` flag in ``listing_state``), otherwise ``unknown`` (no fresh
  snapshot, or availability not published, e.g. page watchers / manual-only facilities).
"""

from __future__ import annotations

import statistics
from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal

from sqlalchemy import BigInteger, ColumnElement, Row, Select, case, distinct, func, literal_column, or_, select
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.sql.functions import FunctionElement

from storagemon.api.queries import snapshot_anomaly
from storagemon.api.schemas import (
    AnalyticsSummaryOut,
    AvgPricePerM2Out,
    DistrictPointOut,
    DistrictSeriesOut,
    DistrictsTimeseriesOut,
    EventGroupCountsOut,
    Events7dOut,
    PriceBucketGroupOut,
    PriceBucketsOut,
    PriceBucketStatsOut,
    SizeBucketOut,
)
from storagemon.db.models import (
    District,
    Event,
    Facility,
    FacilitySnapshotRow,
    Listing,
    ListingState,
    Operator,
    ScrapeRun,
    Source,
)
from storagemon.timeutil import app_tz, ensure_utc_naive

EVENTS_WINDOW = timedelta(days=7)
MIN_CARRY = timedelta(hours=6)
CARRY_INTERVALS = 3

EVENT_TYPE_GROUPS: dict[str, str] = {
    "became_available": "availability",
    "became_unavailable": "availability",
    "count_changed": "availability",
    "status_changed": "availability",
    "available_from_changed": "availability",
    "price_changed": "prices",
    "promo_started": "promos",
    "promo_ended": "promos",
    "promo_changed": "promos",
    "listing_appeared": "catalog",
    "listing_absent": "catalog",
    "listing_returned": "catalog",
    "listing_gone_confirmed": "catalog",
    "capacity_changed": "catalog",
    "baseline": "service",
}

Bucket = Literal["hour", "day"]
BUCKET_SECONDS: dict[str, int] = {"hour": 3600, "day": 86400}
DEFAULT_RANGE: dict[str, timedelta] = {"hour": timedelta(days=7), "day": timedelta(days=30)}
MAX_BUCKETS: dict[str, int] = {"hour": 24 * 31 + 1, "day": 400}

# (key, label, lower bound exclusive, upper bound inclusive) in m²
SIZE_BUCKETS: tuple[tuple[str, str, float | None, float | None], ...] = (
    ("0-2", "≤2", None, 2.0),
    ("2-4", "2–4", 2.0, 4.0),
    ("4-6", "4–6", 4.0, 6.0),
    ("6-9", "6–9", 6.0, 9.0),
    ("9-14", "9–14", 9.0, 14.0),
    ("14+", ">14", 14.0, None),
)


class AnalyticsRangeError(ValueError):
    """Invalid time range / bucket combination (-> HTTP 422)."""


# --- dialect-specific SQL ------------------------------------------------------------------------
class epoch_seconds(FunctionElement[int]):  # noqa: N801 - SQL function style
    """Whole seconds since 1970-01-01 of a naive-UTC DATETIME column, independent of the session time zone."""

    type = BigInteger()
    inherit_cache = True
    name = "epoch_seconds"


@compiles(epoch_seconds)
def _epoch_seconds_mysql(element: epoch_seconds, compiler: Any, **kw: Any) -> str:
    (arg,) = list(element.clauses)
    return f"TIMESTAMPDIFF(SECOND, '1970-01-01 00:00:00', {compiler.process(arg, **kw)})"


@compiles(epoch_seconds, "sqlite")
def _epoch_seconds_sqlite(element: epoch_seconds, compiler: Any, **kw: Any) -> str:
    (arg,) = list(element.clauses)
    return f"CAST(strftime('%s', {compiler.process(arg, **kw)}) AS INTEGER)"


class int_div(FunctionElement[int]):  # noqa: N801
    """Integer division of two non-negative integer expressions."""

    type = BigInteger()
    inherit_cache = True
    name = "int_div"


@compiles(int_div)
def _int_div_mysql(element: int_div, compiler: Any, **kw: Any) -> str:
    left, right = list(element.clauses)
    return f"(({compiler.process(left, **kw)}) DIV {compiler.process(right, **kw)})"


@compiles(int_div, "sqlite")
def _int_div_sqlite(element: int_div, compiler: Any, **kw: Any) -> str:
    left, right = list(element.clauses)
    return f"(({compiler.process(left, **kw)}) / {compiler.process(right, **kw)})"


# --- shared helpers ------------------------------------------------------------------------------
@dataclass(frozen=True)
class FacilityInfo:
    id: int
    key: str
    district_key: str
    operator_id: int
    carry_limit: timedelta
    exposes_availability: bool


@dataclass(frozen=True)
class SnapPoint:
    facility_id: int
    observed_at: datetime
    listings_present: int
    listings_available: int
    units_available_sum: int | None


def _int(value: Any) -> int:
    return int(value or 0)


def active_facilities(session: Session) -> dict[int, FacilityInfo]:
    exposing = set(
        session.scalars(
            select(distinct(Listing.facility_id))
            .join(ListingState, ListingState.listing_id == Listing.id)
            .where(ListingState.available.is_not(None))
        )
    )
    rows = session.execute(
        select(Facility.id, Facility.key, Facility.district_key, Facility.operator_id, Source.base_interval_min)
        .outerjoin(Source, Source.key == Facility.source_key)
        .where(Facility.active.is_(True))
    ).tuples()
    out: dict[int, FacilityInfo] = {}
    for fid, key, district_key, operator_id, interval_min in rows:
        carry = max(MIN_CARRY, timedelta(minutes=CARRY_INTERVALS * (interval_min or 0)))
        out[fid] = FacilityInfo(fid, key, district_key, operator_id, carry, fid in exposing)
    return out


def held_back_snapshot_ids(session: Session, facility_ids: Collection[int], lo: datetime, hi: datetime) -> list[int]:
    fs = FacilitySnapshotRow
    if not facility_ids:
        return []
    rows = session.execute(
        select(fs.id, fs.meta)
        .join(ScrapeRun, ScrapeRun.id == fs.run_id)
        .where(
            ScrapeRun.status == "anomaly",
            fs.facility_id.in_(list(facility_ids)),
            fs.observed_at >= lo,
            fs.observed_at <= hi,
        )
    ).tuples()
    ids = []
    for snapshot_id, meta in rows:
        anomaly = snapshot_anomaly(meta)
        if anomaly is not None and not anomaly.accepted:
            ids.append(snapshot_id)
    return ids


def _snap(row: Row[Any]) -> SnapPoint:
    return SnapPoint(row.facility_id, row.observed_at, row.listings_present, row.listings_available, row.units_available_sum)


def latest_usable_snapshots(
    session: Session,
    facility_ids: Collection[int],
    *,
    before: datetime,
    not_before: datetime,
    exclude_ids: Collection[int] = (),
    inclusive: bool = True,
) -> dict[int, SnapPoint]:
    """facility_id -> latest snapshot in [not_before, before] (or ``< before``) not in ``exclude_ids``."""
    if not facility_ids:
        return {}
    fs = FacilitySnapshotRow
    conditions = [
        fs.facility_id.in_(list(facility_ids)),
        fs.observed_at >= not_before,
        fs.observed_at <= before if inclusive else fs.observed_at < before,
    ]
    if exclude_ids:
        conditions.append(fs.id.not_in(list(exclude_ids)))
    rn = func.row_number().over(partition_by=fs.facility_id, order_by=(fs.observed_at.desc(), fs.id.desc()))
    inner = (
        select(
            fs.facility_id, fs.observed_at, fs.listings_present, fs.listings_available, fs.units_available_sum,
            rn.label("rn"),
        )
        .where(*conditions)
        .subquery()
    )
    rows = session.execute(select(inner).where(inner.c.rn == 1))
    return {row.facility_id: _snap(row) for row in rows}


def facility_state(info: FacilityInfo, snap: SnapPoint | None, at: datetime) -> str:
    if snap is None or at - snap.observed_at > info.carry_limit:
        return "unknown"
    if snap.listings_available > 0:
        return "available"
    if snap.units_available_sum is not None or info.exposes_availability:
        return "sold_out"
    return "unknown"


# --- summary -------------------------------------------------------------------------------------
def build_summary(session: Session, now: datetime) -> AnalyticsSummaryOut:
    facilities = active_facilities(session)
    ids = list(facilities)
    max_carry = max((f.carry_limit for f in facilities.values()), default=MIN_CARRY)
    excluded = held_back_snapshot_ids(session, ids, now - max_carry, now)
    latest = latest_usable_snapshots(session, ids, before=now, not_before=now - max_carry, exclude_ids=excluded)

    states: dict[str, str] = {}
    units_known = uncounted_facilities = uncounted_listings = listings_present = listings_available = 0
    for fid, info in sorted(facilities.items(), key=lambda item: item[1].key):
        snap = latest.get(fid)
        state = facility_state(info, snap, now)
        states[info.key] = state
        if state == "unknown" or snap is None:
            continue
        listings_present += snap.listings_present
        listings_available += snap.listings_available
        if snap.units_available_sum is not None:
            units_known += snap.units_available_sum
        elif state == "available":
            uncounted_facilities += 1
            uncounted_listings += snap.listings_available

    fs = FacilitySnapshotRow
    data_since, last_snapshot_at = session.execute(select(func.min(fs.observed_at), func.max(fs.observed_at))).one()
    avg_rows, avg_all = _avg_price_per_m2(session)
    promos, promo_facilities = session.execute(
        select(func.count(), func.count(distinct(Listing.facility_id)))
        .select_from(ListingState)
        .join(Listing, Listing.id == ListingState.listing_id)
        .join(Facility, Facility.id == Listing.facility_id)
        .where(
            Facility.active.is_(True),
            ListingState.present.is_(True),
            or_(ListingState.promo_text.is_not(None), ListingState.promo_price_nok.is_not(None)),
        )
    ).one()
    counted = list(states.values())
    return AnalyticsSummaryOut(
        generated_at=now,
        data_since=data_since,
        last_snapshot_at=last_snapshot_at,
        facilities_total_monitored=len(facilities),
        facilities_with_availability=counted.count("available"),
        facilities_sold_out=counted.count("sold_out"),
        facilities_unknown=counted.count("unknown"),
        facility_states=states,
        units_available_known=units_known,
        facilities_available_uncounted=uncounted_facilities,
        listings_available_uncounted=uncounted_listings,
        listings_present=listings_present,
        listings_available=listings_available,
        events_7d=_events_since(session, now - EVENTS_WINDOW, now),
        avg_price_per_m2=avg_rows,
        avg_price_per_m2_all=avg_all,
        promos_active=_int(promos),
        promos_active_facilities=_int(promo_facilities),
    )


def _events_since(session: Session, since: datetime, until: datetime) -> Events7dOut:
    """Counts by type/group/severity; freed = became_available + available listing_appeared + count up;
    rented = became_unavailable + count down + listing_gone_confirmed of an incomplete catalogue.

    A unit type whose free count crosses zero emits both ``count_changed`` and ``became_*`` for the same
    listing in the same run; that is one change, so the ``became_*`` event is not counted again in
    freed/rented (``total``/``by_type`` still count every event). The dashboard collapses the same pairs.
    """
    window = (
        Event.detected_at >= since,
        Event.detected_at <= until,
        Facility.active.is_(True),
    )
    rows = session.execute(
        select(Event.type, Event.severity, func.count())
        .join(Facility, Facility.id == Event.facility_id)
        .where(*window)
        .group_by(Event.type, Event.severity)
    ).tuples()
    out = Events7dOut()
    groups: dict[str, int] = defaultdict(int)
    for type_, severity, count in rows:
        out.total += count
        out.by_type[type_] = out.by_type.get(type_, 0) + count
        groups[EVENT_TYPE_GROUPS.get(type_, "service")] += count
        if severity == "major":
            out.major += count
        if type_ == "listing_appeared" and severity == "major":
            out.freed += count
    out.by_group = EventGroupCountsOut(**groups)
    detail = list(
        session.execute(
            select(Event.type, Event.new_value, Event.run_id, Event.listing_id)
            .join(Facility, Facility.id == Event.facility_id)
            .where(
                *window,
                Event.type.in_(("count_changed", "listing_gone_confirmed", "became_available", "became_unavailable")),
            )
        ).tuples()
    )
    counted = {
        (run_id, listing_id)
        for type_, _, run_id, listing_id in detail
        if type_ == "count_changed" and run_id is not None and listing_id is not None
    }
    for type_, new_value, run_id, listing_id in detail:
        payload = new_value if isinstance(new_value, dict) else {}
        if type_ in ("became_available", "became_unavailable"):
            if (run_id, listing_id) in counted:
                continue
            if type_ == "became_available":
                out.freed += 1
            else:
                out.rented += 1
        elif type_ == "count_changed":
            delta = payload.get("delta")
            if isinstance(delta, int) and delta > 0:
                out.freed += 1
            elif isinstance(delta, int) and delta < 0:
                out.rented += 1
        elif payload.get("complete_catalog") is False:
            out.rented += 1
    return out


def _avg_price_per_m2(session: Session) -> tuple[list[AvgPricePerM2Out], list[AvgPricePerM2Out]]:
    per_m2 = ListingState.price_nok / Listing.size_m2
    rows = session.execute(
        select(Facility.district_key, Listing.category, func.avg(per_m2), func.count())
        .select_from(ListingState)
        .join(Listing, Listing.id == ListingState.listing_id)
        .join(Facility, Facility.id == Listing.facility_id)
        .join(District, District.key == Facility.district_key)
        .where(
            Facility.active.is_(True),
            ListingState.present.is_(True),
            ListingState.price_nok.is_not(None),
            ListingState.price_nok > 0,
            Listing.size_m2 > 0,
        )
        .group_by(District.sort_order, Facility.district_key, Listing.category)
        .order_by(District.sort_order, Facility.district_key, Listing.category)
    ).tuples()
    by_district: list[AvgPricePerM2Out] = []
    totals: dict[str, list[float]] = defaultdict(lambda: [0.0, 0])
    for district_key, category, avg, count in rows:
        avg_f = float(avg)
        by_district.append(
            AvgPricePerM2Out(district_key=district_key, category=category, avg_price_per_m2_nok=round(avg_f, 1), listings=count)
        )
        totals[category][0] += avg_f * count
        totals[category][1] += count
    overall = [
        AvgPricePerM2Out(district_key=None, category=category, avg_price_per_m2_nok=round(total / count, 1), listings=int(count))
        for category, (total, count) in sorted(totals.items())
    ]
    return by_district, overall


# --- district time series ------------------------------------------------------------------------
def _utc(local: datetime) -> datetime:
    return ensure_utc_naive(local)


def _offset_s(tz: Any, utc_naive: datetime) -> int:
    offset = utc_naive.replace(tzinfo=UTC).astimezone(tz).utcoffset()
    return int(offset.total_seconds()) if offset is not None else 0


def utc_offset_segments(tz: Any, start: datetime, end: datetime) -> list[tuple[datetime | None, int]]:
    """[(None, offset0), (utc_instant, offset1), ...]: the zone's UTC offset over [start, end]
    (transitions located to the hour)."""
    current = _offset_s(tz, start)
    segments: list[tuple[datetime | None, int]] = [(None, current)]
    cursor = start
    while cursor < end:
        step_end = min(cursor + timedelta(days=1), end)
        if _offset_s(tz, step_end) == current:
            cursor = step_end
            continue
        hour = cursor.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
        while hour < step_end and _offset_s(tz, hour) == current:
            hour += timedelta(hours=1)
        hour = min(hour, step_end)
        current = _offset_s(tz, hour)
        segments.append((hour, current))
        cursor = hour
    return segments


def bucket_starts(bucket: str, start: datetime, end: datetime) -> list[tuple[int, datetime]]:
    """(bucket index, naive-UTC start) for every bucket touching [start, end]; hours are UTC hours
    (Oslo offsets are whole hours), days are APP_TZ calendar days."""
    out: list[tuple[int, datetime]] = []
    if bucket == "hour":
        cursor = start.replace(minute=0, second=0, microsecond=0)
        while cursor <= end:
            out.append((int(cursor.replace(tzinfo=UTC).timestamp()) // 3600, cursor))
            cursor += timedelta(hours=1)
        return out
    tz = app_tz()
    day = start.replace(tzinfo=UTC).astimezone(tz).date()
    last = end.replace(tzinfo=UTC).astimezone(tz).date()
    epoch_day = date(1970, 1, 1)
    while day <= last:
        out.append(((day - epoch_day).days, _utc(datetime.combine(day, time.min, tzinfo=tz))))
        day += timedelta(days=1)
    return out


def bucket_expression(bucket: str, column: Any, start: datetime, end: datetime) -> ColumnElement[int]:
    seconds = BUCKET_SECONDS[bucket]
    if bucket == "hour":
        return int_div(epoch_seconds(column), literal_column(str(seconds)))
    segments = utc_offset_segments(app_tz(), start, end)
    if len(segments) == 1:
        offset: Any = literal_column(str(segments[0][1]))
    else:
        offset = case(
            *[(column >= instant, literal_column(str(off))) for instant, off in reversed(segments[1:])],
            else_=literal_column(str(segments[0][1])),
        )
    return int_div(epoch_seconds(column) + offset, literal_column(str(seconds)))


def resolve_range(bucket: str, start: datetime | None, end: datetime | None, now: datetime) -> tuple[datetime, datetime]:
    if bucket not in BUCKET_SECONDS:
        raise AnalyticsRangeError(f"bucket must be one of {sorted(BUCKET_SECONDS)}")
    end = min(end, now) if end is not None else now
    start = start if start is not None else end - DEFAULT_RANGE[bucket]
    if start > end:
        raise AnalyticsRangeError("'from' must not be after 'to' (or after now)")
    return start, end


def build_districts_timeseries(
    session: Session, bucket: str, start: datetime | None, end: datetime | None, now: datetime
) -> DistrictsTimeseriesOut:
    start, end = resolve_range(bucket, start, end, now)
    buckets = bucket_starts(bucket, start, end)
    if len(buckets) > MAX_BUCKETS[bucket]:
        raise AnalyticsRangeError(
            f"range too long for bucket={bucket}: {len(buckets)} buckets (max {MAX_BUCKETS[bucket]})"
        )
    range_start = buckets[0][1]
    facilities = active_facilities(session)
    ids = list(facilities)
    max_carry = max((f.carry_limit for f in facilities.values()), default=MIN_CARRY)
    excluded = held_back_snapshot_ids(session, ids, range_start - max_carry, end)

    carried = latest_usable_snapshots(
        session, ids, before=range_start, not_before=range_start - max_carry, exclude_ids=excluded, inclusive=False
    )
    in_range = _latest_per_bucket(session, bucket, ids, range_start, end, excluded)

    districts = list(session.scalars(select(District).order_by(District.sort_order, District.key)))
    active_counts: dict[str, int] = defaultdict(int)
    for info in facilities.values():
        active_counts[info.district_key] += 1
    points: dict[str, list[DistrictPointOut]] = {d.key: [] for d in districts}
    for position, (index, bucket_start) in enumerate(buckets):
        bucket_end = buckets[position + 1][1] if position + 1 < len(buckets) else None
        as_of = min(bucket_end, end) if bucket_end is not None else end
        for snap in in_range.get(index, ()):
            carried[snap.facility_id] = snap
        totals: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for fid, snap in carried.items():
            info = facilities.get(fid)
            if info is None or as_of - snap.observed_at > info.carry_limit:
                continue
            agg = totals[info.district_key]
            agg["reporting"] += 1
            agg["listings_present"] += snap.listings_present
            agg["listings_available"] += snap.listings_available
            if snap.units_available_sum is not None:
                agg["with_units"] += 1
                agg["units"] += snap.units_available_sum
            if facility_state(info, snap, as_of) == "sold_out":
                agg["sold_out"] += 1
        for district in districts:
            agg = totals.get(district.key)
            if not agg:
                points[district.key].append(DistrictPointOut(t=bucket_start))
                continue
            points[district.key].append(
                DistrictPointOut(
                    t=bucket_start,
                    units_available_sum=agg["units"] if agg["with_units"] else None,
                    listings_available=agg["listings_available"],
                    listings_present=agg["listings_present"],
                    facilities_sold_out=agg["sold_out"],
                    facilities_reporting=agg["reporting"],
                    facilities_with_units=agg["with_units"],
                )
            )
    return DistrictsTimeseriesOut(
        bucket=bucket,  # type: ignore[arg-type]
        tz=str(app_tz()),
        start=range_start,
        end=end,
        generated_at=now,
        bucket_starts=[b for _, b in buckets],
        districts=[
            DistrictSeriesOut(
                key=d.key,
                name_ru=d.name_ru,
                sort_order=d.sort_order,
                facilities_active=active_counts.get(d.key, 0),
                points=points[d.key],
            )
            for d in districts
        ],
    )


def _latest_per_bucket(
    session: Session, bucket: str, facility_ids: Iterable[int], start: datetime, end: datetime, excluded: list[int]
) -> dict[int, list[SnapPoint]]:
    """bucket index -> latest usable snapshot per facility within that bucket (one windowed query)."""
    ids = list(facility_ids)
    if not ids:
        return {}
    out: dict[int, list[SnapPoint]] = defaultdict(list)
    for row in session.execute(latest_per_bucket_statement(bucket, ids, start, end, excluded)):
        out[int(row.bucket)].append(_snap(row))
    return out


def latest_per_bucket_statement(
    bucket: str, facility_ids: list[int], start: datetime, end: datetime, excluded: list[int]
) -> Select[Any]:
    fs = FacilitySnapshotRow
    bucket_col = bucket_expression(bucket, fs.observed_at, start, end)
    conditions = [fs.facility_id.in_(facility_ids), fs.observed_at >= start, fs.observed_at <= end]
    if excluded:
        conditions.append(fs.id.not_in(excluded))
    rn = func.row_number().over(
        partition_by=(fs.facility_id, bucket_expression(bucket, fs.observed_at, start, end)),
        order_by=(fs.observed_at.desc(), fs.id.desc()),
    )
    inner = (
        select(
            fs.facility_id, fs.observed_at, fs.listings_present, fs.listings_available, fs.units_available_sum,
            bucket_col.label("bucket"), rn.label("rn"),
        )
        .where(*conditions)
        .subquery()
    )
    return select(inner).where(inner.c.rn == 1).order_by(inner.c.bucket, inner.c.observed_at)


# --- price buckets -------------------------------------------------------------------------------
def size_bucket_key(size_m2: float) -> str:
    for key, _label, low, high in SIZE_BUCKETS:
        if (low is None or size_m2 > low) and (high is None or size_m2 <= high):
            return key
    return SIZE_BUCKETS[-1][0]


def _bucket_stats(values_by_bucket: dict[str, list[float]]) -> list[PriceBucketStatsOut]:
    stats = []
    for key, *_ in SIZE_BUCKETS:
        values = values_by_bucket.get(key) or []
        if not values:
            stats.append(PriceBucketStatsOut(bucket=key))
            continue
        stats.append(
            PriceBucketStatsOut(
                bucket=key,
                listings=len(values),
                median_price_per_m2_nok=round(statistics.median(values), 1),
                mean_price_per_m2_nok=round(statistics.fmean(values), 1),
                min_price_per_m2_nok=round(min(values), 1),
                max_price_per_m2_nok=round(max(values), 1),
            )
        )
    return stats


def build_price_buckets(
    session: Session, group: str, categories: list[str] | None, available_only: bool
) -> PriceBucketsOut:
    if group == "operator":
        key_col, name_col, order_cols = Operator.key, Operator.name, (Operator.name, Operator.key)
    else:
        key_col, name_col, order_cols = District.key, District.name_ru, (District.sort_order, District.key)
    stmt = (
        select(key_col, name_col, Listing.size_m2, ListingState.price_nok)
        .select_from(ListingState)
        .join(Listing, Listing.id == ListingState.listing_id)
        .join(Facility, Facility.id == Listing.facility_id)
        .join(District, District.key == Facility.district_key)
        .join(Operator, Operator.id == Facility.operator_id)
        .where(
            Facility.active.is_(True),
            ListingState.present.is_(True),
            ListingState.price_nok.is_not(None),
            ListingState.price_nok > 0,
            Listing.size_m2 > 0,
        )
        .order_by(*order_cols)
    )
    if categories:
        stmt = stmt.where(Listing.category.in_(categories))
    if available_only:
        stmt = stmt.where(ListingState.available.is_(True))

    names: dict[str, str] = {}
    per_group: dict[str, dict[str, list[float]]] = {}
    overall: dict[str, list[float]] = defaultdict(list)
    for key, name, size_m2, price_nok in session.execute(stmt).tuples():
        value = price_nok / size_m2
        bucket_key = size_bucket_key(size_m2)
        names.setdefault(key, name)
        per_group.setdefault(key, defaultdict(list))[bucket_key].append(value)
        overall[bucket_key].append(value)

    def group_out(key: str, name: str, values: dict[str, list[float]]) -> PriceBucketGroupOut:
        return PriceBucketGroupOut(
            key=key, name=name, listings=sum(len(v) for v in values.values()), buckets=_bucket_stats(values)
        )

    return PriceBucketsOut(
        group="operator" if group == "operator" else "district",
        categories=list(categories or []),
        available_only=available_only,
        size_buckets=[SizeBucketOut(key=k, label=label, min_m2=low, max_m2=high) for k, label, low, high in SIZE_BUCKETS],
        groups=[group_out(key, names[key], values) for key, values in per_group.items()],
        overall=group_out("all", "Все", overall),
    )
