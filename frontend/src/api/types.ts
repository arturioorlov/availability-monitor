/**
 * Typed models for the storagemon REST API (/api).
 *
 * Source of truth for existing endpoints: backend/src/storagemon/api/schemas.py.
 * Auth (/api/auth/*) and analytics (/api/analytics/*) follow dashboard spec §5; the backend was
 * built in parallel, so check schemas.py if a field is missing at runtime.
 *
 * Conventions: every timestamp is an ISO 8601 string with the UTC offset
 * (e.g. "2026-09-17T14:28:07.589609+02:00"); dates are "YYYY-MM-DD". Use src/lib/format.ts to render.
 */

// ---------------------------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------------------------

export const LISTING_STATUSES = ['available', 'rented', 'reserve_from', 'waitlist', 'listed', 'unknown'] as const
export type ListingStatus = (typeof LISTING_STATUSES)[number]

export const CATEGORIES = ['indoor_heated', 'indoor_unheated', 'container', 'drive_in', 'parking', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

export const EVENT_TYPES = [
  'baseline',
  'listing_appeared',
  'listing_absent',
  'listing_gone_confirmed',
  'listing_returned',
  'became_available',
  'became_unavailable',
  'count_changed',
  'status_changed',
  'available_from_changed',
  'price_changed',
  'promo_started',
  'promo_ended',
  'promo_changed',
  'capacity_changed',
] as const
export type EventType = (typeof EVENT_TYPES)[number]

export const SEVERITIES = ['info', 'minor', 'major'] as const
export type Severity = (typeof SEVERITIES)[number]

export const RUN_STATUSES = ['running', 'ok', 'partial', 'anomaly', 'blocked', 'failed'] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

export const RUN_TRIGGERS = ['schedule', 'manual', 'cli'] as const
export type RunTrigger = (typeof RUN_TRIGGERS)[number]

export const MANUAL_METHODS = ['call', 'email', 'visit', 'web', 'other'] as const
export type ManualMethod = (typeof MANUAL_METHODS)[number]

export type Granularity = 'unit' | 'type'

/** Known district keys (registry); the API may add more, so treat as string where it comes from data. */
export type DistrictKey = 'districts_1' | 'district_two' | 'districts_3' | 'fictional_0'

/** Facility-level state derived in src/lib/facility-state.ts (used by map markers, badges, filters). */
export type FacilityState = 'available' | 'soldout' | 'unknown'
/** The same state as spelled by /api/analytics/summary (`facility_states`). Convert with fromApiFacilityState(). */
export type ApiFacilityState = 'available' | 'sold_out' | 'unknown'

/** ISO 8601 datetime with offset. */
export type IsoDateTime = string
/** YYYY-MM-DD */
export type IsoDate = string

export interface Page<T> {
  total: number
  limit: number
  offset: number
  items: T[]
}

// ---------------------------------------------------------------------------------------------
// Auth (spec §5.1)
// ---------------------------------------------------------------------------------------------

/**
 * GET /api/auth/me, POST /api/auth/login. `username` is null and `auth_enabled` false when the
 * backend runs without credentials (local dev) — treat that as "logged in".
 */
export interface AuthUser {
  username: string | null
  auth_enabled: boolean
}

export interface LogoutResult {
  ok: boolean
}

export interface LoginRequest {
  username: string
  password: string
}

// ---------------------------------------------------------------------------------------------
// Health (public)
// ---------------------------------------------------------------------------------------------

export interface SourceHealth {
  key: string
  enabled: boolean
  last_run_status: RunStatus | null
  last_run_at: IsoDateTime | null
}

export interface Health {
  status: 'ok' | 'degraded' | 'error'
  db_ok: boolean
  checked_at: IsoDateTime
  scheduler_alive: boolean
  scheduler_heartbeat_at: IsoDateTime | null
  scheduler_heartbeat_age_s: number | null
  scheduler_progress_at: IsoDateTime | null
  sources: SourceHealth[]
}

// ---------------------------------------------------------------------------------------------
// Districts / overview
// ---------------------------------------------------------------------------------------------

export interface District {
  key: string
  name_ru: string
  sort_order: number
  facilities_active: number
}

export interface OverviewFacility {
  key: string
  name: string
  operator_key: string
  operator_name: string
  source_key: string | null
  active: boolean
  lat: number | null
  lon: number | null
  last_snapshot_at: IsoDateTime | null
  listings_present: number | null
  listings_available: number | null
  units_available_sum: number | null
  /** Anomaly reason of the latest snapshot, null when normal. */
  snapshot_anomaly: string | null
  last_run_status: RunStatus | null
  last_run_at: IsoDateTime | null
  events_7d: number
}

export interface OverviewDistrict {
  key: string
  name_ru: string
  sort_order: number
  facilities: OverviewFacility[]
}

export interface Overview {
  generated_at: IsoDateTime
  districts: OverviewDistrict[]
}

// ---------------------------------------------------------------------------------------------
// Facilities / listings
// ---------------------------------------------------------------------------------------------

export interface Operator {
  key: string
  name: string
  website: string | null
  org_nr: string | null
}

export interface SnapshotAnomaly {
  reason: string
  accepted: boolean
}

export interface Snapshot {
  run_id: number
  observed_at: IsoDateTime
  listings_present: number
  listings_available: number
  units_available_sum: number | null
  complete_catalog: boolean
  anomaly: SnapshotAnomaly | null
  meta: Record<string, unknown>
}

export interface ListingState {
  present: boolean
  absent_since: IsoDateTime | null
  absence_confirmed: boolean
  last_seen_at: IsoDateTime
  status: ListingStatus
  available: boolean | null
  available_count: number | null
  price_nok: number | null
  promo_price_nok: number | null
  promo_text: string | null
  available_from: IsoDate | null
  last_observation_id: number | null
  total_count: number | null
  capacity_lower_bound: number | null
  raw_status: string | null
  extra: Record<string, unknown> | null
}

export interface Listing {
  id: number
  external_id: string
  granularity: Granularity
  name: string
  category: Category
  size_m2: number | null
  volume_m3: number | null
  first_seen_at: IsoDateTime
  last_seen_at: IsoDateTime
  state: ListingState | null
}

export interface Facility {
  key: string
  name: string
  operator: Operator
  source_key: string | null
  district_key: string
  address: string | null
  lat: number | null
  lon: number | null
  active: boolean
  /** true: sold-out listings stay in the source; false: sold-out listings disappear. */
  complete_catalog_hint: boolean | null
  min_listings_expected: number | null
  capacity_units_known: number | null
  capacity_m2_est: number | null
  opened_on: IsoDate | null
  notes: string | null
  latest_snapshot: Snapshot | null
  listings: Listing[]
}

export interface TimeseriesPoint {
  run_id: number
  observed_at: IsoDateTime
  listings_present: number
  listings_available: number
  units_available_sum: number | null
  complete_catalog: boolean
  anomaly: SnapshotAnomaly | null
}

export interface FacilityTimeseries {
  facility_key: string
  points: TimeseriesPoint[]
}

export interface Observation {
  id: number
  run_id: number
  observed_at: IsoDateTime
  status: ListingStatus
  available: boolean | null
  available_count: number | null
  total_count: number | null
  capacity_lower_bound: number | null
  price_nok: number | null
  promo_price_nok: number | null
  promo_text: string | null
  available_from: IsoDate | null
  raw_status: string | null
  extra: Record<string, unknown> | null
}

export interface ListingHistory {
  facility_key: string
  listing: Listing
  observations: Observation[]
}

export interface PriceChange {
  event_id: number
  detected_at: IsoDateTime
  old_price_nok: number | null
  new_price_nok: number | null
  delta: number | null
  /** Percent, e.g. 0.7 means +0.7 % */
  pct: number | null
}

export interface PriceRow {
  facility_key: string
  facility_name: string
  district_key: string
  listing_id: number
  external_id: string
  name: string
  granularity: Granularity
  category: Category
  size_m2: number | null
  volume_m3: number | null
  present: boolean
  status: ListingStatus
  available: boolean | null
  available_count: number | null
  price_nok: number | null
  promo_price_nok: number | null
  promo_text: string | null
  price_per_m2_nok: number | null
  last_seen_at: IsoDateTime
  last_price_change: PriceChange | null
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

/**
 * old_value / new_value payloads by type (backend events.py). All fields optional on the client
 * because older rows or future types may differ; always read defensively.
 */
export interface EventPayload {
  // generic listing snapshot (_obs_values / _state_values)
  status?: ListingStatus | null
  /** Listing payloads: boolean flag. `baseline`: number of available listings. */
  available?: boolean | number | null
  available_count?: number | null
  total_count?: number | null
  capacity_lower_bound?: number | null
  price_nok?: number | null
  promo_price_nok?: number | null
  promo_text?: string | null
  available_from?: IsoDate | null
  last_seen_at?: IsoDateTime | null
  // listing_appeared
  reappeared?: boolean
  // count_changed / price_changed
  delta?: number | null
  pct?: number | null
  // listing_absent / listing_returned / listing_gone_confirmed
  absent_since?: IsoDateTime | null
  hours_absent?: number | null
  complete_catalog?: boolean
  // baseline
  listings?: number
  [key: string]: unknown
}

export interface StorageEvent {
  id: number
  detected_at: IsoDateTime
  run_id: number | null
  type: EventType
  severity: Severity
  /** Technical English message from the backend; show describeEvent() text instead. */
  message: string
  old_value: EventPayload | null
  new_value: EventPayload | null
  facility_key: string
  facility_name: string
  district_key: string
  listing_id: number | null
  listing_external_id: string | null
  listing_name: string | null
}

// ---------------------------------------------------------------------------------------------
// Sources / runs
// ---------------------------------------------------------------------------------------------

export interface RunSummary {
  id: number
  trigger: RunTrigger
  status: RunStatus
  started_at: IsoDateTime
  finished_at: IsoDateTime | null
}

export interface Source {
  key: string
  adapter: string
  enabled: boolean
  base_interval_min: number
  peak_interval_min: number
  current_interval_min: number
  quiet_start_hour: number | null
  quiet_end_hour: number | null
  params: Record<string, unknown>
  notes: string | null
  facility_keys: string[]
  last_run: RunSummary | null
  last_ok_at: IsoDateTime | null
  consecutive_failures: number
  next_due_at: IsoDateTime | null
  due_now: boolean
  due_reason: string | null
  run_requested: boolean
}

export interface Run {
  id: number
  source_key: string
  trigger: RunTrigger
  status: RunStatus
  started_at: IsoDateTime
  finished_at: IsoDateTime | null
  duration_s: number | null
  requests_count: number
  bytes_total: number
  listings_count: number
  error_text: string | null
  warnings: string[] | null
}

export interface RunRequestResult {
  source_key: string
  queued: boolean
  detail: string
  pending: string[]
}

// ---------------------------------------------------------------------------------------------
// Manual observations
// ---------------------------------------------------------------------------------------------

/** Suggested structure for ManualObservationIn.prices (the API accepts any JSON). */
export interface ManualPriceEntry {
  size_m2: number | null
  price_nok: number | null
  note?: string | null
}

export interface ManualObservationInput {
  facility_key: string
  observed_on?: IsoDate | null
  method: ManualMethod
  summary: string
  availability_text?: string | null
  prices?: ManualPriceEntry[] | null
  capacity_units?: number | null
  capacity_m2?: number | null
  notes?: string | null
}

export interface ManualObservation {
  id: number
  facility_key: string
  facility_name: string
  observed_on: IsoDate
  method: ManualMethod
  summary: string
  availability_text: string | null
  /** Free JSON; the dashboard writes ManualPriceEntry[] but older rows may differ. */
  prices: unknown
  capacity_units: number | null
  capacity_m2: number | null
  notes: string | null
  created_at: IsoDateTime
}

// ---------------------------------------------------------------------------------------------
// Analytics (spec §5.2) — mirrors backend schemas.py AnalyticsSummaryOut / DistrictsTimeseriesOut /
// PriceBucketsOut (backend/src/storagemon/api/analytics.py documents the rules).
// ---------------------------------------------------------------------------------------------

/** Event type groups used by the events filter and analytics (see src/lib/i18n.ts EVENT_GROUPS). */
export type EventGroup = 'availability' | 'prices' | 'promos' | 'catalog' | 'service'

export interface AvgPricePerM2 {
  /** null in `avg_price_per_m2_all` (all districts). */
  district_key: string | null
  category: Category
  avg_price_per_m2_nok: number
  listings: number
}

export interface Events7d {
  total: number
  major: number
  /** Units/listings that freed up (became_available, available listing_appeared, count up). */
  freed: number
  /** Units/listings that were taken (became_unavailable, count down, gone from an incomplete catalogue). */
  rented: number
  by_group: Record<EventGroup, number>
  by_type: Partial<Record<EventType, number>>
}

export interface AnalyticsSummary {
  generated_at: IsoDateTime
  /** First snapshot time: start of the collected history (use for DataSparseNotice `since`). */
  data_since: IsoDateTime | null
  last_snapshot_at: IsoDateTime | null
  facilities_total_monitored: number
  facilities_with_availability: number
  facilities_sold_out: number
  facilities_unknown: number
  /** facility key → state (backend rules; prefer this over client-side derivation when present). */
  facility_states: Record<string, ApiFacilityState>
  /** Sum of units_available_sum where sources expose unit counts. */
  units_available_known: number
  /** Facilities with free listings but no unit counts ("ещё N площадок без точных чисел"). */
  facilities_available_uncounted: number
  listings_available_uncounted: number
  listings_present: number
  listings_available: number
  events_7d: Events7d
  /** Per district and category (present listings, list price). */
  avg_price_per_m2: AvgPricePerM2[]
  /** Per category over all districts (district_key null). */
  avg_price_per_m2_all: AvgPricePerM2[]
  promos_active: number
  promos_active_facilities: number
}

export type TimeBucket = 'hour' | 'day'

export interface DistrictTimeseriesPoint {
  /** Bucket start (ISO, UTC). */
  t: IsoDateTime
  /** null when no facility in the district reports unit counts in this bucket. */
  units_available_sum: number | null
  listings_available: number | null
  listings_present: number | null
  facilities_sold_out: number | null
  facilities_reporting: number
  facilities_with_units: number
}

export interface DistrictTimeseries {
  key: string
  name_ru: string
  sort_order: number
  facilities_active: number
  points: DistrictTimeseriesPoint[]
}

export interface DistrictsTimeseries {
  bucket: TimeBucket
  tz: string
  start: IsoDateTime
  end: IsoDateTime
  generated_at: IsoDateTime
  bucket_starts: IsoDateTime[]
  districts: DistrictTimeseries[]
}

export type PriceBucketGroupBy = 'district' | 'operator'

export interface SizeBucketDef {
  /** "0-2" | "2-4" | "4-6" | "6-9" | "9-14" | "14+" (see src/lib/size-buckets.ts). */
  key: string
  /** "≤2", "2–4", … (without the unit; use sizeBucketLabel(key) for "≤2 м²"). */
  label: string
  /** exclusive */
  min_m2: number | null
  /** inclusive */
  max_m2: number | null
}

export interface PriceBucketStat {
  bucket: string
  listings: number
  median_price_per_m2_nok: number | null
  mean_price_per_m2_nok: number | null
  min_price_per_m2_nok: number | null
  max_price_per_m2_nok: number | null
}

export interface PriceBucketGroup {
  /** district key or operator key */
  key: string
  name: string
  listings: number
  buckets: PriceBucketStat[]
}

export interface PriceBuckets {
  group: PriceBucketGroupBy
  categories: Category[]
  available_only: boolean
  size_buckets: SizeBucketDef[]
  groups: PriceBucketGroup[]
  /** All groups combined. */
  overall: PriceBucketGroup
}
