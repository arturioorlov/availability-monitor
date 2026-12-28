"""Pydantic request/response models (spec §11).

``OsloDateTime``: stored naive-UTC datetimes become aware APP_TZ (Europe/Oslo) datetimes and are
serialised as ISO 8601 with offset, e.g. ``2026-09-17T12:00:00+02:00``.
The ``Literal`` aliases mirror the DB/event constants; tests assert they stay in sync.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any, Generic, Literal, TypeVar

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from storagemon.timeutil import to_oslo

OsloDateTime = Annotated[datetime, AfterValidator(to_oslo)]

EventType = Literal[
    "baseline",
    "listing_appeared",
    "listing_absent",
    "listing_gone_confirmed",
    "listing_returned",
    "became_available",
    "became_unavailable",
    "count_changed",
    "status_changed",
    "available_from_changed",
    "price_changed",
    "promo_started",
    "promo_ended",
    "promo_changed",
    "capacity_changed",
]
Severity = Literal["info", "minor", "major"]
RunStatus = Literal["running", "ok", "partial", "anomaly", "blocked", "failed"]
ManualMethod = Literal["call", "email", "visit", "web", "other"]

T = TypeVar("T")


class ApiModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(ApiModel, Generic[T]):
    total: int
    limit: int
    offset: int
    items: list[T]


# --- health / districts / overview ------------------------------------------------------------
class SourceHealthOut(ApiModel):
    key: str
    enabled: bool
    last_run_status: str | None = None
    last_run_at: OsloDateTime | None = None


class HealthOut(ApiModel):
    status: Literal["ok", "degraded", "error"]
    db_ok: bool
    checked_at: OsloDateTime
    scheduler_alive: bool = False
    scheduler_heartbeat_at: OsloDateTime | None = None
    scheduler_heartbeat_age_s: float | None = None
    scheduler_progress_at: OsloDateTime | None = None  # last time the scheduler loop itself moved on
    sources: list[SourceHealthOut] = Field(default_factory=list)


class DistrictOut(ApiModel):
    key: str
    name_ru: str
    sort_order: int
    facilities_active: int = 0


class OverviewFacilityOut(ApiModel):
    key: str
    name: str
    operator_key: str
    operator_name: str
    source_key: str | None
    active: bool
    lat: float | None = None
    lon: float | None = None
    last_snapshot_at: OsloDateTime | None = None
    listings_present: int | None = None
    listings_available: int | None = None
    units_available_sum: int | None = None
    snapshot_anomaly: str | None = None
    last_run_status: str | None = None
    last_run_at: OsloDateTime | None = None
    events_7d: int = 0


class OverviewDistrictOut(ApiModel):
    key: str
    name_ru: str
    sort_order: int
    facilities: list[OverviewFacilityOut]


class OverviewOut(ApiModel):
    generated_at: OsloDateTime
    districts: list[OverviewDistrictOut]


# --- facilities / listings --------------------------------------------------------------------
class OperatorOut(ApiModel):
    key: str
    name: str
    website: str | None = None
    org_nr: str | None = None


class AnomalyOut(ApiModel):
    reason: str
    accepted: bool = False


class SnapshotOut(ApiModel):
    run_id: int
    observed_at: OsloDateTime
    listings_present: int
    listings_available: int
    units_available_sum: int | None = None
    complete_catalog: bool
    anomaly: AnomalyOut | None = None
    meta: dict[str, Any] = Field(default_factory=dict)


class TimeseriesPointOut(ApiModel):
    run_id: int
    observed_at: OsloDateTime
    listings_present: int
    listings_available: int
    units_available_sum: int | None = None
    complete_catalog: bool
    anomaly: AnomalyOut | None = None


class TimeseriesOut(ApiModel):
    facility_key: str
    points: list[TimeseriesPointOut]


class ListingStateOut(ApiModel):
    """``listing_state`` plus the capacity/raw fields of its last observation."""

    present: bool
    absent_since: OsloDateTime | None = None
    absence_confirmed: bool
    last_seen_at: OsloDateTime
    status: str
    available: bool | None = None
    available_count: int | None = None
    price_nok: int | None = None
    promo_price_nok: int | None = None
    promo_text: str | None = None
    available_from: date | None = None
    last_observation_id: int | None = None
    total_count: int | None = None
    capacity_lower_bound: int | None = None
    raw_status: str | None = None
    extra: dict[str, Any] | None = None


class ListingOut(ApiModel):
    id: int
    external_id: str
    granularity: str
    name: str
    category: str
    size_m2: float | None = None
    volume_m3: float | None = None
    first_seen_at: OsloDateTime
    last_seen_at: OsloDateTime
    state: ListingStateOut | None = None


class FacilityOut(ApiModel):
    key: str
    name: str
    operator: OperatorOut
    source_key: str | None = None
    district_key: str
    address: str | None = None
    lat: float | None = None
    lon: float | None = None
    active: bool
    complete_catalog_hint: bool | None = None
    min_listings_expected: int | None = None
    capacity_units_known: int | None = None
    capacity_m2_est: float | None = None
    opened_on: date | None = None
    notes: str | None = None
    latest_snapshot: SnapshotOut | None = None
    listings: list[ListingOut] = Field(default_factory=list)


class ObservationOut(ApiModel):
    id: int
    run_id: int
    observed_at: OsloDateTime
    status: str
    available: bool | None = None
    available_count: int | None = None
    total_count: int | None = None
    capacity_lower_bound: int | None = None
    price_nok: int | None = None
    promo_price_nok: int | None = None
    promo_text: str | None = None
    available_from: date | None = None
    raw_status: str | None = None
    extra: dict[str, Any] | None = None


class ListingHistoryOut(ApiModel):
    facility_key: str
    listing: ListingOut
    observations: list[ObservationOut]


class PriceChangeOut(ApiModel):
    event_id: int
    detected_at: OsloDateTime
    old_price_nok: int | None = None
    new_price_nok: int | None = None
    delta: int | None = None
    pct: float | None = None


class PriceOut(ApiModel):
    facility_key: str
    facility_name: str
    district_key: str
    listing_id: int
    external_id: str
    name: str
    granularity: str
    category: str
    size_m2: float | None = None
    volume_m3: float | None = None
    present: bool
    status: str
    available: bool | None = None
    available_count: int | None = None
    price_nok: int | None = None
    promo_price_nok: int | None = None
    promo_text: str | None = None
    price_per_m2_nok: float | None = None
    last_seen_at: OsloDateTime
    last_price_change: PriceChangeOut | None = None


# --- events / runs / sources ------------------------------------------------------------------
class EventOut(ApiModel):
    id: int
    detected_at: OsloDateTime
    run_id: int | None = None
    type: str
    severity: str
    message: str
    old_value: Any = None
    new_value: Any = None
    facility_key: str
    facility_name: str
    district_key: str
    listing_id: int | None = None
    listing_external_id: str | None = None
    listing_name: str | None = None


class RunOut(ApiModel):
    id: int
    source_key: str
    trigger: str
    status: str
    started_at: OsloDateTime
    finished_at: OsloDateTime | None = None
    duration_s: float | None = None
    requests_count: int
    bytes_total: int
    listings_count: int
    error_text: str | None = None
    warnings: list[str] | None = None


class RunSummaryOut(ApiModel):
    id: int
    trigger: str
    status: str
    started_at: OsloDateTime
    finished_at: OsloDateTime | None = None


class SourceOut(ApiModel):
    key: str
    adapter: str
    enabled: bool
    base_interval_min: int
    peak_interval_min: int
    current_interval_min: int
    quiet_start_hour: int | None = None
    quiet_end_hour: int | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    notes: str | None = None
    facility_keys: list[str] = Field(default_factory=list)
    last_run: RunSummaryOut | None = None
    last_ok_at: OsloDateTime | None = None
    consecutive_failures: int = 0
    next_due_at: OsloDateTime | None = None
    due_now: bool = False
    due_reason: str | None = None
    run_requested: bool = False


class RunRequestOut(ApiModel):
    source_key: str
    queued: bool
    detail: str
    pending: list[str]


# --- manual observations ----------------------------------------------------------------------
# availability_text/notes are TEXT columns: 65,535 bytes on MariaDB, where STRICT mode rejects longer
# values (HTTP 500). 16,000 characters fit even if every character takes 4 bytes in utf8mb4.
MANUAL_TEXT_MAX = 16_000


class ManualObservationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    facility_key: str = Field(min_length=1, max_length=64)
    observed_on: date | None = Field(default=None, description="Defaults to today (Europe/Oslo).")
    method: ManualMethod
    summary: str = Field(min_length=1, max_length=500)
    availability_text: str | None = Field(default=None, max_length=MANUAL_TEXT_MAX)
    prices: Any = Field(default=None, description='Free JSON, e.g. [{"size_m2": 5, "price_nok": 1290}]')
    capacity_units: int | None = Field(default=None, ge=0)
    capacity_m2: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=MANUAL_TEXT_MAX)


class ManualObservationOut(ApiModel):
    id: int
    facility_key: str
    facility_name: str
    observed_on: date
    method: str
    summary: str
    availability_text: str | None = None
    prices: Any = None
    capacity_units: int | None = None
    capacity_m2: float | None = None
    notes: str | None = None
    created_at: OsloDateTime


# --- auth (dashboard spec §5.1) ---------------------------------------------------------------
class LoginIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    username: str = Field(max_length=256)
    password: str = Field(max_length=1024)


class AuthUserOut(ApiModel):
    """``username`` is null when auth is disabled (``auth_enabled=false``, dev only)."""

    username: str | None = None
    auth_enabled: bool = True


class LogoutOut(ApiModel):
    ok: bool = True


# --- analytics (dashboard spec §5.2) ----------------------------------------------------------
FacilityState = Literal["available", "sold_out", "unknown"]


class EventGroupCountsOut(ApiModel):
    availability: int = 0
    prices: int = 0
    promos: int = 0
    catalog: int = 0
    service: int = 0


class Events7dOut(ApiModel):
    total: int = 0
    major: int = 0
    freed: int = 0
    rented: int = 0
    by_group: EventGroupCountsOut = Field(default_factory=EventGroupCountsOut)
    by_type: dict[str, int] = Field(default_factory=dict)


class AvgPricePerM2Out(ApiModel):
    district_key: str | None = None
    category: str
    avg_price_per_m2_nok: float
    listings: int


class AnalyticsSummaryOut(ApiModel):
    generated_at: OsloDateTime
    data_since: OsloDateTime | None = None
    last_snapshot_at: OsloDateTime | None = None
    facilities_total_monitored: int
    facilities_with_availability: int
    facilities_sold_out: int
    facilities_unknown: int
    facility_states: dict[str, FacilityState] = Field(default_factory=dict)
    units_available_known: int
    facilities_available_uncounted: int
    listings_available_uncounted: int
    listings_present: int
    listings_available: int
    events_7d: Events7dOut
    avg_price_per_m2: list[AvgPricePerM2Out] = Field(default_factory=list)
    avg_price_per_m2_all: list[AvgPricePerM2Out] = Field(default_factory=list)
    promos_active: int
    promos_active_facilities: int


class DistrictPointOut(ApiModel):
    t: OsloDateTime
    units_available_sum: int | None = None
    listings_available: int | None = None
    listings_present: int | None = None
    facilities_sold_out: int | None = None
    facilities_reporting: int = 0
    facilities_with_units: int = 0


class DistrictSeriesOut(ApiModel):
    key: str
    name_ru: str
    sort_order: int
    facilities_active: int
    points: list[DistrictPointOut]


class DistrictsTimeseriesOut(ApiModel):
    bucket: Literal["hour", "day"]
    tz: str
    start: OsloDateTime
    end: OsloDateTime
    generated_at: OsloDateTime
    bucket_starts: list[OsloDateTime]
    districts: list[DistrictSeriesOut]


class SizeBucketOut(ApiModel):
    key: str
    label: str
    min_m2: float | None = None  # exclusive
    max_m2: float | None = None  # inclusive


class PriceBucketStatsOut(ApiModel):
    bucket: str
    listings: int = 0
    median_price_per_m2_nok: float | None = None
    mean_price_per_m2_nok: float | None = None
    min_price_per_m2_nok: float | None = None
    max_price_per_m2_nok: float | None = None


class PriceBucketGroupOut(ApiModel):
    key: str
    name: str
    listings: int
    buckets: list[PriceBucketStatsOut]


class PriceBucketsOut(ApiModel):
    group: Literal["district", "operator"]
    categories: list[str] = Field(default_factory=list)
    available_only: bool = False
    size_buckets: list[SizeBucketOut]
    groups: list[PriceBucketGroupOut]
    overall: PriceBucketGroupOut
