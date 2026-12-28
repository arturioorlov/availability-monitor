"""State diff -> events (spec §7, step 4).

``apply_snapshot`` is called by ingest for a facility snapshot that passed the anomaly guard. It
reads/updates ``listing_state`` and returns unsaved ``Event`` rows (the caller adds them).

Rules beyond the spec wording:
- ``baseline`` is emitted when the facility has no ``listing_state`` rows and no earlier
  ``baseline`` event (a baseline with 0 listings creates no state rows; its first listings later
  are ``listing_appeared``).
- ``status_changed`` is suppressed when ``became_available``/``became_unavailable`` was emitted for
  the same listing in the same run (the status flip is implied).
- ``price_changed``/``count_changed``/``became_*`` need both old and new values non-null;
  ``available_from_changed`` fires on any difference incl. null <-> date.
- ``listing_state.available``/``available_count``/``price_nok`` keep the last known non-null value
  when an observation has None (value not readable this run), so the change around such a gap is
  still reported; ``status`` always follows the latest observation (e.g. ``unknown``).
- A listing that reappears after a confirmed absence emits only ``listing_appeared``
  (``new_value.reappeared = true``); a flicker (``listing_returned``) is followed by normal field diffs.
- The absence confirmation check runs for every absent listing on every processed run.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from storagemon.db.models import Event, Facility, Listing, ListingState, Observation

MESSAGE_MAX = 500
PRICE_MAJOR_PCT = 3.0

EVENT_TYPES: tuple[str, ...] = (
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
)

MAJOR = "major"
MINOR = "minor"
INFO = "info"


@dataclass
class ObservedListing:
    listing: Listing
    observation: Observation


def normalise_promo_text(text: str | None) -> str | None:
    if text is None:
        return None
    norm = " ".join(text.split()).casefold()
    return norm or None


def price_severity(old: int, new: int) -> str:
    if old == 0:
        return MAJOR
    pct = abs(new - old) / abs(old) * 100.0
    return MINOR if pct < PRICE_MAJOR_PCT else MAJOR


def count_severity(old: int, new: int) -> str:
    return MAJOR if (old == 0) != (new == 0) else MINOR


def _iso(value: date | datetime | None) -> str | None:
    return None if value is None else value.isoformat()


def _obs_values(obs: Observation) -> dict[str, Any]:
    return {
        "status": obs.status,
        "available": obs.available,
        "available_count": obs.available_count,
        "total_count": obs.total_count,
        "capacity_lower_bound": obs.capacity_lower_bound,
        "price_nok": obs.price_nok,
        "promo_price_nok": obs.promo_price_nok,
        "promo_text": obs.promo_text,
        "available_from": _iso(obs.available_from),
    }


def _state_values(st: ListingState) -> dict[str, Any]:
    return {
        "status": st.status,
        "available": st.available,
        "available_count": st.available_count,
        "price_nok": st.price_nok,
        "promo_price_nok": st.promo_price_nok,
        "promo_text": st.promo_text,
        "available_from": _iso(st.available_from),
        "last_seen_at": _iso(st.last_seen_at),
    }


class _Emitter:
    def __init__(self, facility: Facility, run_id: int | None, now: datetime) -> None:
        self.facility = facility
        self.run_id = run_id
        self.now = now
        self.events: list[Event] = []

    def emit(
        self,
        type_: str,
        severity: str,
        message: str,
        listing: Listing | None = None,
        old: Any = None,
        new: Any = None,
    ) -> Event:
        prefix = f"{self.facility.key}: " + (f"{listing.name} [{listing.external_id}] " if listing else "")
        event = Event(
            detected_at=self.now,
            run_id=self.run_id,
            facility_id=self.facility.id,
            listing_id=listing.id if listing else None,
            type=type_,
            severity=severity,
            old_value=old,
            new_value=new,
            message=(prefix + message)[:MESSAGE_MAX],
        )
        self.events.append(event)
        return event


def _update_state(st: ListingState, obs: Observation, now: datetime) -> None:
    st.present = True
    st.absent_since = None
    st.absence_confirmed = False
    st.last_observation_id = obs.id
    st.last_seen_at = now
    st.status = obs.status
    # None = "not readable this run": keep the last known value so the next reading is diffed against it.
    if obs.available is not None:
        st.available = obs.available
    if obs.available_count is not None:
        st.available_count = obs.available_count
    if obs.price_nok is not None:
        st.price_nok = obs.price_nok
    st.promo_price_nok = obs.promo_price_nok
    st.promo_text = obs.promo_text
    st.available_from = obs.available_from


def _new_state(listing: Listing, obs: Observation, now: datetime) -> ListingState:
    st = ListingState(listing_id=listing.id, status=obs.status, last_seen_at=now)
    _update_state(st, obs, now)
    return st


def _diff_fields(
    em: _Emitter, listing: Listing, st: ListingState, prev_obs: Observation | None, obs: Observation
) -> None:
    availability_event = False
    if st.available is not None and obs.available is not None and st.available != obs.available:
        availability_event = True
        em.emit(
            "became_available" if obs.available else "became_unavailable",
            MAJOR,
            "became available" if obs.available else "became unavailable",
            listing,
            {"available": st.available, "status": st.status},
            {"available": obs.available, "status": obs.status},
        )

    if st.available_count is not None and obs.available_count is not None and st.available_count != obs.available_count:
        delta = obs.available_count - st.available_count
        em.emit(
            "count_changed",
            count_severity(st.available_count, obs.available_count),
            f"available count {st.available_count} -> {obs.available_count} ({delta:+d})",
            listing,
            {"available_count": st.available_count},
            {"available_count": obs.available_count, "delta": delta},
        )

    if st.status != obs.status and not availability_event:
        em.emit(
            "status_changed", MINOR, f"status {st.status} -> {obs.status}", listing,
            {"status": st.status}, {"status": obs.status},
        )

    if st.available_from != obs.available_from:
        em.emit(
            "available_from_changed",
            MINOR,
            f"available from {_iso(st.available_from)} -> {_iso(obs.available_from)}",
            listing,
            {"available_from": _iso(st.available_from)},
            {"available_from": _iso(obs.available_from)},
        )

    if st.price_nok is not None and obs.price_nok is not None and st.price_nok != obs.price_nok:
        delta = obs.price_nok - st.price_nok
        pct = round(delta / st.price_nok * 100.0, 2) if st.price_nok else None
        em.emit(
            "price_changed",
            price_severity(st.price_nok, obs.price_nok),
            f"price {st.price_nok} -> {obs.price_nok} NOK ({delta:+d})",
            listing,
            {"price_nok": st.price_nok},
            {"price_nok": obs.price_nok, "delta": delta, "pct": pct},
        )

    _diff_promo(em, listing, st, obs)

    if prev_obs is not None:
        old_cap = (prev_obs.total_count, prev_obs.capacity_lower_bound)
        new_cap = (obs.total_count, obs.capacity_lower_bound)
        if old_cap != new_cap:
            em.emit(
                "capacity_changed",
                MINOR,
                f"capacity total {old_cap[0]} -> {new_cap[0]}, lower bound {old_cap[1]} -> {new_cap[1]}",
                listing,
                {"total_count": old_cap[0], "capacity_lower_bound": old_cap[1]},
                {"total_count": new_cap[0], "capacity_lower_bound": new_cap[1]},
            )


def _diff_promo(em: _Emitter, listing: Listing, st: ListingState, obs: Observation) -> None:
    old_key = (normalise_promo_text(st.promo_text), st.promo_price_nok)
    new_key = (normalise_promo_text(obs.promo_text), obs.promo_price_nok)
    had = any(v is not None for v in old_key)
    has = any(v is not None for v in new_key)
    old = {"promo_text": st.promo_text, "promo_price_nok": st.promo_price_nok}
    new = {"promo_text": obs.promo_text, "promo_price_nok": obs.promo_price_nok}
    if not had and has:
        em.emit("promo_started", MAJOR, f"promo started: {obs.promo_text or obs.promo_price_nok}", listing, old, new)
    elif had and not has:
        em.emit("promo_ended", MAJOR, f"promo ended: {st.promo_text or st.promo_price_nok}", listing, old, new)
    elif had and has and old_key != new_key:
        em.emit("promo_changed", MINOR, f"promo changed: {obs.promo_text or obs.promo_price_nok}", listing, old, new)


def _has_baseline(session: Session, facility_id: int) -> bool:
    return (
        session.scalar(
            select(Event.id).where(Event.facility_id == facility_id, Event.type == "baseline").limit(1)
        )
        is not None
    )


def apply_snapshot(
    session: Session,
    *,
    facility: Facility,
    run_id: int | None,
    observed: list[ObservedListing],
    complete_catalog: bool,
    now: datetime,
    absence_confirm_hours: float,
) -> list[Event]:
    """Diff observed listings against listing_state, update state, return new (unsaved) events.

    Observations must be flushed (have ids). Listing ids in ``observed`` must be unique.
    """
    em = _Emitter(facility, run_id, now)
    states: dict[int, ListingState] = {
        st.listing_id: st
        for st in session.scalars(
            select(ListingState).join(Listing, Listing.id == ListingState.listing_id).where(
                Listing.facility_id == facility.id
            )
        )
    }

    if not states and not _has_baseline(session, facility.id):
        for item in observed:
            session.add(_new_state(item.listing, item.observation, now))
        available = sum(1 for item in observed if item.observation.available is True)
        em.emit(
            "baseline",
            INFO,
            f"baseline: {len(observed)} listings, {available} available",
            None,
            None,
            {"listings": len(observed), "available": available, "complete_catalog": complete_catalog},
        )
        return em.events

    prev_obs_ids = [st.last_observation_id for st in states.values() if st.last_observation_id is not None]
    prev_obs: dict[int, Observation] = (
        {o.id: o for o in session.scalars(select(Observation).where(Observation.id.in_(prev_obs_ids)))}
        if prev_obs_ids
        else {}
    )
    listings_by_id: dict[int, Listing] = {}
    seen: set[int] = set()

    for item in observed:
        listing, obs = item.listing, item.observation
        seen.add(listing.id)
        st = states.get(listing.id)
        if st is None:
            em.emit(
                "listing_appeared",
                MAJOR if obs.available is True else INFO,
                "new listing appeared" + (" (available)" if obs.available is True else ""),
                listing,
                None,
                _obs_values(obs) | {"reappeared": False},
            )
            session.add(_new_state(listing, obs, now))
            continue
        if not st.present:
            if st.absence_confirmed:
                em.emit(
                    "listing_appeared",
                    MAJOR if obs.available is True else INFO,
                    "listing reappeared after confirmed absence",
                    listing,
                    _state_values(st) | {"absent_since": _iso(st.absent_since)},
                    _obs_values(obs) | {"reappeared": True},
                )
                _update_state(st, obs, now)
                continue
            hours = (now - st.absent_since).total_seconds() / 3600.0 if st.absent_since else None
            em.emit(
                "listing_returned",
                INFO,
                "listing returned before absence was confirmed"
                + (f" (absent {hours:.1f} h)" if hours is not None else ""),
                listing,
                {"absent_since": _iso(st.absent_since)},
                {"hours_absent": None if hours is None else round(hours, 2)},
            )
        _diff_fields(em, listing, st, prev_obs.get(st.last_observation_id or -1), obs)
        _update_state(st, obs, now)

    missing = [lid for lid in states if lid not in seen]
    if missing:
        listings_by_id = {l.id: l for l in session.scalars(select(Listing).where(Listing.id.in_(missing)))}
    confirm_after = timedelta(hours=absence_confirm_hours)
    for lid in missing:
        st = states[lid]
        listing = listings_by_id[lid]
        if st.present:
            st.present = False
            st.absent_since = now
            em.emit(
                "listing_absent", INFO, "listing missing from snapshot", listing,
                _state_values(st), {"absent_since": _iso(now)},
            )
        if not st.absence_confirmed and st.absent_since is not None and now - st.absent_since >= confirm_after:
            st.absence_confirmed = True
            hours = (now - st.absent_since).total_seconds() / 3600.0
            meaning = "removed from catalogue" if complete_catalog else "rented or withdrawn"
            em.emit(
                "listing_gone_confirmed",
                MAJOR,
                f"gone for {hours:.1f} h: {meaning}",
                listing,
                _state_values(st) | {"absent_since": _iso(st.absent_since)},
                {"hours_absent": round(hours, 2), "complete_catalog": complete_catalog},
            )
    return em.events
