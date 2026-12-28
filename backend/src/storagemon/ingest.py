"""Persist a SourceResult for a run (spec §7): listings, observations, facility snapshots,
anomaly guard, events; plus raw payload storage.

One transaction per facility. Anomaly bookkeeping lives in ``facility_snapshots.meta["_anomaly"]``
(``{"reason": str, "accepted": bool}``); the guard accepts the condition as real when the two
previous snapshots of the facility were anomalous too (3 consecutive).
"previous snapshot had >= 1 listings" is evaluated as "listing_state has >= 1 present listing",
which stays correct across the skipped (anomalous) runs.
``units_available_sum`` is null unless some listing exposes countable availability
(``available_count`` set, or a unit-granularity listing with ``available`` set).
"""

from __future__ import annotations

import gzip
import logging
from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from storagemon.adapters.base import (
    CATEGORIES,
    GRANULARITIES,
    STATUSES,
    FacilitySnapshot,
    FetchRecord,
    ListingObs,
    SourceResult,
)
from storagemon.config import Settings, get_settings
from storagemon.db.models import (
    Event,
    Facility,
    FacilitySnapshotRow,
    Listing,
    ListingState,
    Observation,
    RawPayload,
)
from storagemon.db.session import SessionFactory, session_scope
from storagemon.events import ObservedListing, apply_snapshot

log = logging.getLogger(__name__)

ANOMALY_META_KEY = "_anomaly"
ANOMALY_ACCEPT_AFTER = 3


@dataclass
class FacilityIngestResult:
    facility_key: str
    facility_id: int | None = None
    listings_count: int = 0
    skipped_reason: str | None = None
    anomaly_reason: str | None = None
    anomaly_accepted: bool = False
    baseline: bool = False
    events_count: int = 0
    event_types: list[str] = field(default_factory=list)

    @property
    def anomalous(self) -> bool:
        """True when the guard held the snapshot back (events skipped)."""
        return self.anomaly_reason is not None and not self.anomaly_accepted


@dataclass
class IngestResult:
    facilities: list[FacilityIngestResult] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    missing_facilities: list[str] = field(default_factory=list)

    @property
    def listings_count(self) -> int:
        return sum(f.listings_count for f in self.facilities)

    @property
    def events_count(self) -> int:
        return sum(f.events_count for f in self.facilities)

    @property
    def has_unaccepted_anomaly(self) -> bool:
        return any(f.anomalous for f in self.facilities)

    @property
    def is_partial(self) -> bool:
        return bool(self.missing_facilities) or any(f.skipped_reason for f in self.facilities)


def ingest_source_result(
    session_factory: SessionFactory,
    run_id: int,
    result: SourceResult,
    now: datetime,
    settings: Settings | None = None,
) -> IngestResult:
    settings = settings or get_settings()
    out = IngestResult()
    for snap in result.facilities:
        with session_scope(session_factory) as session:
            out.facilities.append(
                ingest_facility(session, run_id, result.source_key, snap, now, settings, out.warnings)
            )
    with session_factory() as session:
        expected = set(
            session.scalars(
                select(Facility.key).where(Facility.source_key == result.source_key, Facility.active.is_(True))
            )
        )
    returned = {snap.facility_key for snap in result.facilities}
    out.missing_facilities = sorted(expected - returned)
    for key in out.missing_facilities:
        out.warnings.append(f"facility {key} expected but not returned by adapter")
    return out


def _validate_listing(obs: ListingObs) -> str | None:
    if not obs.external_id:
        return "empty external_id"
    if len(obs.external_id) > 255:
        return f"external_id longer than 255 chars: {obs.external_id[:40]}..."
    if obs.granularity not in GRANULARITIES:
        return f"{obs.external_id}: invalid granularity {obs.granularity!r}"
    if obs.category not in CATEGORIES:
        return f"{obs.external_id}: invalid category {obs.category!r}"
    if obs.status not in STATUSES:
        return f"{obs.external_id}: invalid status {obs.status!r}"
    return None


def ingest_facility(
    session: Session,
    run_id: int,
    source_key: str,
    snap: FacilitySnapshot,
    now: datetime,
    settings: Settings,
    warnings: list[str],
) -> FacilityIngestResult:
    res = FacilityIngestResult(facility_key=snap.facility_key)
    facility = session.scalar(select(Facility).where(Facility.key == snap.facility_key))
    if facility is None:
        res.skipped_reason = "unknown facility"
        warnings.append(f"facility {snap.facility_key}: not in registry, snapshot skipped")
        return res
    if facility.source_key != source_key:
        res.skipped_reason = f"facility belongs to source {facility.source_key}"
        warnings.append(f"facility {snap.facility_key}: belongs to source {facility.source_key}, snapshot skipped")
        return res
    res.facility_id = facility.id

    listings_obs: list[ListingObs] = []
    seen_ids: set[str] = set()
    for obs in snap.listings:
        problem = _validate_listing(obs)
        if problem is None and obs.external_id in seen_ids:
            problem = f"duplicate external_id {obs.external_id}"
        if problem:
            warnings.append(f"facility {snap.facility_key}: listing skipped: {problem}")
            continue
        seen_ids.add(obs.external_id)
        listings_obs.append(obs)
    res.listings_count = len(listings_obs)

    observed = _persist_listings_and_observations(session, facility, run_id, listings_obs, now)

    present_before = session.scalar(
        select(func.count())
        .select_from(ListingState)
        .join(Listing, Listing.id == ListingState.listing_id)
        .where(Listing.facility_id == facility.id, ListingState.present.is_(True))
    ) or 0
    reason = anomaly_reason(len(listings_obs), facility.min_listings_expected, snap.complete_catalog, present_before)
    if reason is not None:
        res.anomaly_reason = reason
        res.anomaly_accepted = _previous_anomaly_streak(session, facility.id) >= ANOMALY_ACCEPT_AFTER - 1

    meta = dict(snap.meta or {})
    if reason is not None:
        meta[ANOMALY_META_KEY] = {"reason": reason, "accepted": res.anomaly_accepted}
    session.add(
        FacilitySnapshotRow(
            run_id=run_id,
            facility_id=facility.id,
            observed_at=now,
            listings_present=len(listings_obs),
            listings_available=sum(1 for o in listings_obs if o.available is True),
            units_available_sum=units_available_sum(listings_obs),
            complete_catalog=snap.complete_catalog,
            meta=meta,
        )
    )
    if res.anomalous:
        log.warning("facility %s anomaly (events skipped): %s", facility.key, reason)
        return res

    events: list[Event] = apply_snapshot(
        session,
        facility=facility,
        run_id=run_id,
        observed=observed,
        complete_catalog=snap.complete_catalog,
        now=now,
        absence_confirm_hours=settings.absence_confirm_hours,
    )
    session.add_all(events)
    res.events_count = len(events)
    res.event_types = [e.type for e in events]
    res.baseline = any(e.type == "baseline" for e in events)
    return res


def anomaly_reason(
    listings_count: int, min_listings_expected: int | None, complete_catalog: bool, present_before: int
) -> str | None:
    if min_listings_expected is not None and listings_count < min_listings_expected:
        return f"{listings_count} listings < min_listings_expected {min_listings_expected}"
    if listings_count == 0 and present_before >= 1 and not complete_catalog:
        return f"0 listings while {present_before} were present before (incomplete catalog)"
    return None


def _previous_anomaly_streak(session: Session, facility_id: int) -> int:
    """Consecutive most recent snapshots (already stored) that carried an anomaly condition."""
    metas = session.scalars(
        select(FacilitySnapshotRow.meta)
        .where(FacilitySnapshotRow.facility_id == facility_id)
        .order_by(FacilitySnapshotRow.observed_at.desc(), FacilitySnapshotRow.id.desc())
        .limit(ANOMALY_ACCEPT_AFTER - 1)
    ).all()
    streak = 0
    for meta in metas:
        if isinstance(meta, dict) and meta.get(ANOMALY_META_KEY):
            streak += 1
        else:
            break
    return streak


def units_available_sum(listings: list[ListingObs]) -> int | None:
    exposed = False
    total = 0
    for obs in listings:
        if obs.available_count is not None:
            exposed = True
            total += obs.available_count
        elif obs.granularity == "unit" and obs.available is not None:
            exposed = True
            total += 1 if obs.available else 0
    return total if exposed else None


def _truncate(value: str | None, limit: int) -> str | None:
    return None if value is None else value[:limit]


def _persist_listings_and_observations(
    session: Session, facility: Facility, run_id: int, listings_obs: list[ListingObs], now: datetime
) -> list[ObservedListing]:
    existing = {
        l.external_id: l
        for l in session.scalars(
            select(Listing).where(
                Listing.facility_id == facility.id,
                Listing.external_id.in_([o.external_id for o in listings_obs]),
            )
        )
    } if listings_obs else {}
    observed: list[ObservedListing] = []
    for obs in listings_obs:
        listing = existing.get(obs.external_id)
        name = _truncate(obs.name, 255) or obs.external_id
        if listing is None:
            listing = Listing(
                facility_id=facility.id,
                external_id=obs.external_id,
                granularity=obs.granularity,
                name=name,
                category=obs.category,
                size_m2=obs.size_m2,
                volume_m3=obs.volume_m3,
                first_seen_at=now,
                last_seen_at=now,
            )
            session.add(listing)
        else:
            listing.granularity = obs.granularity
            listing.name = name
            listing.category = obs.category
            listing.size_m2 = obs.size_m2
            listing.volume_m3 = obs.volume_m3
            listing.last_seen_at = now
        observation = Observation(
            run_id=run_id,
            observed_at=now,
            status=obs.status,
            available=obs.available,
            available_count=obs.available_count,
            total_count=obs.total_count,
            capacity_lower_bound=obs.capacity_lower_bound,
            price_nok=obs.price_nok,
            promo_price_nok=obs.promo_price_nok,
            promo_text=_truncate(obs.promo_text, 500),
            available_from=obs.available_from,
            raw_status=_truncate(obs.raw_status, 1000),
            extra=dict(obs.extra or {}),
        )
        observed.append(ObservedListing(listing=listing, observation=observation))
    session.flush()  # listing ids
    for item in observed:
        item.observation.listing_id = item.listing.id
        session.add(item.observation)
    session.flush()  # observation ids
    return observed


def store_raw_payloads(
    session_factory: SessionFactory,
    run_id: int,
    fetches: list[FetchRecord],
    now: datetime,
    store_bodies: bool,
) -> int:
    """Insert one raw_payloads row per fetch; gzip the body only when its sha256 differs from the
    latest stored body for the same URL. Returns the number of bodies stored."""
    stored = 0
    with session_scope(session_factory) as session:
        for fetch in fetches:
            url = fetch.url[:1024]
            body_gz: bytes | None = None
            if store_bodies and fetch.body is not None:
                latest_sha = session.scalar(
                    select(RawPayload.sha256)
                    .where(RawPayload.url == url, RawPayload.body_gz.is_not(None))
                    .order_by(RawPayload.id.desc())
                    .limit(1)
                )
                if latest_sha != fetch.content_sha256:
                    body_gz = gzip.compress(fetch.body)
                    stored += 1
            session.add(
                RawPayload(
                    run_id=run_id,
                    url=url,
                    method=fetch.method[:8],
                    status_code=fetch.status_code,
                    sha256=fetch.content_sha256,
                    body_gz=body_gz,
                    size_bytes=len(fetch.body) if fetch.body is not None else 0,
                    fetched_at=now,
                )
            )
            session.flush()
    return stored
