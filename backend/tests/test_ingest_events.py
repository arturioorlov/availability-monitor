import gzip
from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import func, select

from storagemon.adapters.base import FacilitySnapshot, FetchRecord, ListingObs, SourceResult
from storagemon.config import Settings
from storagemon.db.models import (
    Event,
    FacilitySnapshotRow,
    Listing,
    ListingState,
    Observation,
    RawPayload,
    ScrapeRun,
)
from storagemon.db.session import session_scope
from storagemon.events import EVENT_TYPES, count_severity, normalise_promo_text, price_severity
from storagemon.ingest import ingest_source_result, store_raw_payloads, units_available_sum

T0 = datetime(2026, 9, 17, 10, 0)


def L(external_id: str, **kw) -> ListingObs:
    kw.setdefault("granularity", "type")
    kw.setdefault("name", f"Unit {external_id}")
    kw.setdefault("category", "indoor_heated")
    return ListingObs(external_id=external_id, **kw)


def snap(*listings: ListingObs, key: str = "fac", complete: bool = True, meta: dict | None = None) -> FacilitySnapshot:
    return FacilitySnapshot(facility_key=key, listings=list(listings), complete_catalog=complete, meta=meta or {})


class Harness:
    def __init__(self, session_factory, settings: Settings, source_key: str = "src") -> None:
        self.sf = session_factory
        self.settings = settings
        self.source_key = source_key

    def run(self, *snapshots: FacilitySnapshot, now: datetime):
        with session_scope(self.sf) as s:
            run = ScrapeRun(source_key=self.source_key, trigger="cli", started_at=now, status="running")
            s.add(run)
            s.flush()
            run_id = run.id
        res = ingest_source_result(self.sf, run_id, SourceResult(self.source_key, list(snapshots), []), now, self.settings)
        with self.sf() as s:
            ids = {l.id: l.external_id for l in s.scalars(select(Listing))}
            events = [
                (e.type, e.severity, ids.get(e.listing_id), e.old_value, e.new_value)
                for e in s.scalars(select(Event).where(Event.run_id == run_id).order_by(Event.id))
            ]
        return res, events

    def state(self, external_id: str) -> ListingState:
        with self.sf() as s:
            return s.scalar(
                select(ListingState).join(Listing, Listing.id == ListingState.listing_id).where(
                    Listing.external_id == external_id
                )
            )


def kinds(events) -> list[tuple[str, str, str | None]]:
    return [(t, sev, eid) for t, sev, eid, _old, _new in events]


@pytest.fixture
def h(fake_source, session_factory, settings) -> Harness:
    fake_source("src", facilities=["fac", "fac2", {"key": "guarded", "min_listings_expected": 3}])
    return Harness(session_factory, settings)


# ---------------------------------------------------------------------------------------------
def test_baseline_only_event_and_snapshot_row(h, session_factory):
    res, events = h.run(
        snap(L("a", available=True, available_count=2), L("b", available=False, available_count=0), L("c")),
        now=T0,
    )
    assert kinds(events) == [("baseline", "info", None)]
    assert events[0][4] == {"listings": 3, "available": 1, "complete_catalog": True}
    [fac] = res.facilities
    assert fac.baseline and fac.listings_count == 3 and not fac.anomaly_reason
    with session_factory() as s:
        row = s.scalar(select(FacilitySnapshotRow))
        assert (row.listings_present, row.listings_available, row.units_available_sum) == (3, 1, 2)
        assert s.scalar(select(func.count()).select_from(Observation)) == 3
        assert s.scalar(select(func.count()).select_from(ListingState)) == 3
    st = h.state("a")
    assert st.present and st.available is True and st.available_count == 2 and st.last_seen_at == T0


def test_listing_appeared_severity(h):
    h.run(snap(L("a")), now=T0)
    _, events = h.run(snap(L("a"), L("free", available=True), L("taken", available=False)), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("listing_appeared", "major", "free"), ("listing_appeared", "info", "taken")]
    assert events[0][4]["reappeared"] is False


def test_absence_then_confirmation_after_48h(h):
    h.run(snap(L("a"), L("b", price_nok=900)), now=T0)
    _, events = h.run(snap(L("a")), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("listing_absent", "info", "b")]
    assert h.state("b").absent_since == T0 + timedelta(hours=1)
    _, events = h.run(snap(L("a")), now=T0 + timedelta(hours=48, minutes=59))
    assert events == []
    _, events = h.run(snap(L("a")), now=T0 + timedelta(hours=49))
    assert kinds(events) == [("listing_gone_confirmed", "major", "b")]
    assert events[0][4] == {"hours_absent": 48.0, "complete_catalog": True}
    assert h.state("b").absence_confirmed is True
    _, events = h.run(snap(L("a")), now=T0 + timedelta(hours=60))
    assert events == []


def test_gone_message_for_incomplete_catalog(h, session_factory):
    h.run(snap(L("a"), L("b"), complete=False), now=T0)
    h.run(snap(L("a"), complete=False), now=T0 + timedelta(hours=1))
    h.run(snap(L("a"), complete=False), now=T0 + timedelta(hours=50))
    with session_factory() as s:
        gone = s.scalar(select(Event).where(Event.type == "listing_gone_confirmed"))
        assert "rented or withdrawn" in gone.message


def test_absence_confirm_hours_setting(fake_source, session_factory):
    fake_source("src", facilities=["fac"])
    h = Harness(session_factory, Settings(_env_file=None, absence_confirm_hours=2))
    h.run(snap(L("a"), L("b")), now=T0)
    h.run(snap(L("a")), now=T0 + timedelta(hours=1))
    _, events = h.run(snap(L("a")), now=T0 + timedelta(hours=3))
    assert kinds(events) == [("listing_gone_confirmed", "major", "b")]


def test_flicker_returns_without_gone(h):
    h.run(snap(L("a"), L("b", price_nok=1000)), now=T0)
    h.run(snap(L("a")), now=T0 + timedelta(hours=2))
    _, events = h.run(snap(L("a"), L("b", price_nok=1100)), now=T0 + timedelta(hours=5))
    assert kinds(events) == [("listing_returned", "info", "b"), ("price_changed", "major", "b")]
    assert events[0][4] == {"hours_absent": 3.0}
    st = h.state("b")
    assert st.present and st.absent_since is None and not st.absence_confirmed
    _, events = h.run(snap(L("a"), L("b", price_nok=1100)), now=T0 + timedelta(hours=60))
    assert events == []


def test_reappeared_after_confirmed_absence(h):
    h.run(snap(L("a"), L("b")), now=T0)
    h.run(snap(L("a")), now=T0 + timedelta(hours=1))
    h.run(snap(L("a")), now=T0 + timedelta(hours=50))
    _, events = h.run(snap(L("a"), L("b", available=True, price_nok=500)), now=T0 + timedelta(hours=70))
    assert kinds(events) == [("listing_appeared", "major", "b")]
    assert events[0][4]["reappeared"] is True and events[0][4]["price_nok"] == 500
    assert h.state("b").absence_confirmed is False


def test_became_available_suppresses_status_changed(h):
    h.run(snap(L("a", available=False, status="rented")), now=T0)
    _, events = h.run(snap(L("a", available=True, status="available")), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("became_available", "major", "a")]
    _, events = h.run(snap(L("a", available=False, status="rented")), now=T0 + timedelta(hours=2))
    assert kinds(events) == [("became_unavailable", "major", "a")]
    # None <-> bool is not an availability change
    _, events = h.run(snap(L("a", available=None, status="rented")), now=T0 + timedelta(hours=3))
    assert events == []


@pytest.mark.parametrize(
    ("old", "new", "severity"),
    [(2, 1, "minor"), (1, 0, "major"), (0, 3, "major"), (3, 5, "minor")],
)
def test_count_changed(h, old, new, severity):
    h.run(snap(L("a", available_count=old)), now=T0)
    _, events = h.run(snap(L("a", available_count=new)), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("count_changed", severity, "a")]
    assert events[0][3] == {"available_count": old}
    assert events[0][4] == {"available_count": new, "delta": new - old}


def test_status_and_available_from_changes(h):
    h.run(snap(L("a", status="reserve_from", available_from=date(2026, 10, 1))), now=T0)
    _, events = h.run(snap(L("a", status="reserve_from", available_from=date(2026, 10, 8))), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("available_from_changed", "minor", "a")]
    assert events[0][3] == {"available_from": "2026-10-01"} and events[0][4] == {"available_from": "2026-10-08"}
    _, events = h.run(snap(L("a", status="available")), now=T0 + timedelta(hours=2))
    assert kinds(events) == [("status_changed", "minor", "a"), ("available_from_changed", "minor", "a")]


@pytest.mark.parametrize(
    ("old", "new", "severity"),
    [(1000, 1020, "minor"), (1000, 1029, "minor"), (1000, 1030, "major"), (1000, 960, "major"), (1419, 1409, "minor")],
)
def test_price_changed_severity(h, old, new, severity):
    h.run(snap(L("a", price_nok=old)), now=T0)
    _, events = h.run(snap(L("a", price_nok=new)), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("price_changed", severity, "a")]
    assert events[0][4]["delta"] == new - old


def test_price_null_transitions_are_silent(h):
    h.run(snap(L("a", price_nok=None)), now=T0)
    _, events = h.run(snap(L("a", price_nok=1000)), now=T0 + timedelta(hours=1))
    assert events == []


def test_promo_events_and_normalisation(h):
    h.run(snap(L("a", price_nok=2090)), now=T0)
    _, events = h.run(snap(L("a", price_nok=2090, promo_text="50% i 2 mnd", promo_price_nok=1045)), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("promo_started", "major", "a")]
    _, events = h.run(snap(L("a", price_nok=2090, promo_text="  50%  I 2 MND ", promo_price_nok=1045)), now=T0 + timedelta(hours=2))
    assert events == []
    _, events = h.run(snap(L("a", price_nok=2090, promo_text="1 kr første måned", promo_price_nok=1045)), now=T0 + timedelta(hours=3))
    assert kinds(events) == [("promo_changed", "minor", "a")]
    _, events = h.run(snap(L("a", price_nok=2090, promo_text="1 kr første måned", promo_price_nok=1)), now=T0 + timedelta(hours=4))
    assert kinds(events) == [("promo_changed", "minor", "a")]
    _, events = h.run(snap(L("a", price_nok=2090)), now=T0 + timedelta(hours=5))
    assert kinds(events) == [("promo_ended", "major", "a")]
    assert events[0][3] == {"promo_text": "1 kr første måned", "promo_price_nok": 1}


def test_capacity_changed(h):
    h.run(snap(L("a", total_count=10, capacity_lower_bound=None)), now=T0)
    _, events = h.run(snap(L("a", total_count=12)), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("capacity_changed", "minor", "a")]
    _, events = h.run(snap(L("a", total_count=12, capacity_lower_bound=37)), now=T0 + timedelta(hours=2))
    assert kinds(events) == [("capacity_changed", "minor", "a")]
    assert events[0][4] == {"total_count": 12, "capacity_lower_bound": 37}


def test_listing_upsert_updates_metadata(h, session_factory):
    h.run(snap(L("a", name="Old", size_m2=4.0)), now=T0)
    h.run(snap(L("a", name="New", size_m2=4.5, category="container")), now=T0 + timedelta(hours=1))
    with session_factory() as s:
        [listing] = s.scalars(select(Listing)).all()
        assert (listing.name, listing.size_m2, listing.category) == ("New", 4.5, "container")
        assert listing.first_seen_at == T0 and listing.last_seen_at == T0 + timedelta(hours=1)


# ---------------------------------------------------------------------------------------------
# anomaly guard
# ---------------------------------------------------------------------------------------------
def test_min_listings_guard_three_consecutive(h, session_factory):
    base = [L("a"), L("b"), L("c")]
    h.run(snap(*base, key="guarded"), now=T0)
    for i in (1, 2):
        res, events = h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=i))
        [fac] = res.facilities
        assert fac.anomaly_reason == "1 listings < min_listings_expected 3"
        assert fac.anomalous and not fac.anomaly_accepted and res.has_unaccepted_anomaly
        assert events == []
        assert h.state("b").present is True  # no absence marking
    res, events = h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=3))
    [fac] = res.facilities
    assert fac.anomaly_reason and fac.anomaly_accepted and not res.has_unaccepted_anomaly
    assert sorted(kinds(events)) == [("listing_absent", "info", "b"), ("listing_absent", "info", "c")]
    with session_factory() as s:
        metas = [r.meta for r in s.scalars(select(FacilitySnapshotRow).order_by(FacilitySnapshotRow.id))]
        assert metas[0] == {}
        assert [m["_anomaly"]["accepted"] for m in metas[1:]] == [False, False, True]
        assert s.scalar(select(func.count()).select_from(Observation)) == 6  # observations always persisted
    # condition persists: still accepted on the 4th run
    res, _ = h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=4))
    assert res.facilities[0].anomaly_accepted


def test_guard_streak_resets_after_normal_snapshot(h):
    full = [L("a"), L("b"), L("c")]
    h.run(snap(*full, key="guarded"), now=T0)
    h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=1))
    h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=2))
    res, events = h.run(snap(*full, key="guarded"), now=T0 + timedelta(hours=3))
    assert res.facilities[0].anomaly_reason is None and events == []
    res, _ = h.run(snap(L("a"), key="guarded"), now=T0 + timedelta(hours=4))
    assert res.facilities[0].anomalous


def test_zero_listings_guard_only_for_incomplete_catalogs(h):
    h.run(snap(L("a"), L("b"), complete=False), now=T0)
    res, events = h.run(snap(complete=False), now=T0 + timedelta(hours=1))
    assert res.facilities[0].anomaly_reason.startswith("0 listings while 2 were present")
    assert events == []

    h.run(snap(L("x"), key="fac2", complete=True), now=T0)
    res, events = h.run(snap(key="fac2", complete=True), now=T0 + timedelta(hours=1))
    assert res.facilities[0].anomaly_reason is None
    assert kinds(events) == [("listing_absent", "info", "x")]


def test_zero_listings_accepted_after_three_runs(h):
    h.run(snap(L("a"), complete=False), now=T0)
    h.run(snap(complete=False), now=T0 + timedelta(hours=1))
    h.run(snap(complete=False), now=T0 + timedelta(hours=2))
    res, events = h.run(snap(complete=False), now=T0 + timedelta(hours=3))
    assert res.facilities[0].anomaly_accepted
    assert kinds(events) == [("listing_absent", "info", "a")]
    # once nothing is present the condition no longer holds
    res, events = h.run(snap(complete=False), now=T0 + timedelta(hours=4))
    assert res.facilities[0].anomaly_reason is None and events == []


def test_first_snapshot_anomalous_then_baseline(h):
    res, events = h.run(snap(L("a"), key="guarded"), now=T0)
    assert res.facilities[0].anomalous and events == []
    _, events = h.run(snap(L("a"), L("b"), L("c"), key="guarded"), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("baseline", "info", None)]


# ---------------------------------------------------------------------------------------------
# validation, partial results, helpers
# ---------------------------------------------------------------------------------------------
def test_invalid_and_duplicate_listings_are_skipped(h):
    res, _ = h.run(
        snap(L("a"), L("a"), L("bad", category="spaceship"), L("", name="x"), L("s", status="weird")),
        now=T0,
    )
    assert res.facilities[0].listings_count == 1
    assert any("duplicate external_id a" in w for w in res.warnings)
    assert any("invalid category" in w for w in res.warnings)
    assert any("empty external_id" in w for w in res.warnings)
    assert any("invalid status" in w for w in res.warnings)


def test_unknown_and_missing_facilities_make_partial(h):
    res, _ = h.run(snap(L("a")), snap(L("z"), key="nope"), now=T0)
    assert res.is_partial
    assert res.facilities[1].skipped_reason == "unknown facility"
    assert res.missing_facilities == ["fac2", "guarded"]


def test_facility_of_other_source_is_skipped(h, fake_source):
    fake_source("other", facilities=["other-fac"])
    res, _ = h.run(snap(L("a"), key="other-fac"), now=T0)
    assert res.facilities[0].skipped_reason == "facility belongs to source other"


def test_units_available_sum_rules():
    assert units_available_sum([L("a", available=True), L("b", available=False)]) is None
    assert units_available_sum([L("a", granularity="unit", available=True), L("b", granularity="unit", available=False)]) == 1
    assert units_available_sum([L("a", available_count=3), L("b", granularity="unit", available=True)]) == 4
    assert units_available_sum([]) is None


def test_severity_helpers():
    assert price_severity(0, 10) == "major"
    assert count_severity(0, 0) == "minor"
    assert normalise_promo_text("  A  b\n") == "a b"
    assert normalise_promo_text("   ") is None


def test_raw_payload_dedupe(fake_source, session_factory):
    fake_source("src", facilities=["fac"])
    with session_scope(session_factory) as s:
        run = ScrapeRun(source_key="src", trigger="cli", started_at=T0, status="running")
        s.add(run)
        s.flush()
        run_id = run.id

    def fetch(url: str, body: bytes) -> FetchRecord:
        import hashlib

        return FetchRecord(url, "GET", 200, 5, hashlib.sha256(body).hexdigest(), body, "text/html")

    stored = store_raw_payloads(
        session_factory,
        run_id,
        [fetch("https://x/a", b"one"), fetch("https://x/a", b"one"), fetch("https://x/b", b"one"), fetch("https://x/a", b"two")],
        T0,
        store_bodies=True,
    )
    assert stored == 3
    assert store_raw_payloads(session_factory, run_id, [fetch("https://x/a", b"two")], T0, store_bodies=True) == 0
    assert store_raw_payloads(session_factory, run_id, [fetch("https://x/c", b"new")], T0, store_bodies=False) == 0
    with session_factory() as s:
        rows = s.scalars(select(RawPayload).order_by(RawPayload.id)).all()
        assert len(rows) == 6
        assert [r.body_gz is not None for r in rows] == [True, False, True, True, False, False]
        assert gzip.decompress(rows[3].body_gz) == b"two"
        assert rows[0].size_bytes == 3 and rows[5].size_bytes == 3


def test_event_types_constant_matches_spec():
    assert len(EVENT_TYPES) == 15 and len(set(EVENT_TYPES)) == 15


# ---------------------------------------------------------------------------------------------
# review regressions
# ---------------------------------------------------------------------------------------------
def test_empty_first_snapshot_is_the_only_baseline(h):
    """F1: a baseline with 0 listings creates no listing_state rows; it must not repeat."""
    _, events = h.run(snap(complete=False), now=T0)
    assert kinds(events) == [("baseline", "info", None)]
    _, events = h.run(snap(complete=False), now=T0 + timedelta(hours=2))
    assert events == []
    _, events = h.run(snap(L("u1", available=True), complete=False), now=T0 + timedelta(hours=4))
    assert kinds(events) == [("listing_appeared", "major", "u1")]


def test_null_observation_keeps_last_known_values(h):
    """F2: an unknown (None) reading must not erase the last known availability/count/price."""
    h.run(snap(L("a", available=False, status="rented", price_nok=1000, available_count=0)), now=T0)
    _, events = h.run(snap(L("a", available=None, status="unknown")), now=T0 + timedelta(hours=1))
    assert kinds(events) == [("status_changed", "minor", "a")]
    st = h.state("a")
    assert (st.status, st.available, st.available_count, st.price_nok) == ("unknown", False, 0, 1000)
    _, events = h.run(
        snap(L("a", available=True, status="available", price_nok=1500, available_count=2)), now=T0 + timedelta(hours=2)
    )
    assert kinds(events) == [
        ("became_available", "major", "a"),
        ("count_changed", "major", "a"),
        ("price_changed", "major", "a"),
    ]
    assert events[0][3] == {"available": False, "status": "unknown"}


def test_truncated_complete_catalog_is_held_back(fake_source, session_factory, settings):
    """A complete catalog shrinking from 14 types to 3 is held back."""
    key = "complete-catalog"
    source = fake_source(facilities=[{"key": key, "min_listings_expected": 10}])
    h = Harness(session_factory, settings, source_key=source)
    types = [L(f"type-{n}", available_count=1) for n in range(14)]
    h.run(snap(*types, key=key), now=T0)
    res, events = h.run(snap(*types[:3], key=key), now=T0 + timedelta(hours=2))
    assert res.facilities[0].anomalous and events == []
