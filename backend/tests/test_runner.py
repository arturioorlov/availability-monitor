import json
from datetime import date, datetime, timedelta

import httpx
import pytest
import yaml
from sqlalchemy import func, select

from storagemon.adapters import register
from storagemon.adapters.base import (
    Adapter,
    FacilitySnapshot,
    FetchRecord,
    ListingObs,
    SourceResult,
)
from storagemon.db.models import Alert, AppKV, Event, FacilitySnapshotRow, RawPayload, ScrapeRun
from storagemon.runner import RunOutcome, run_source, source_result_to_dict, source_result_to_json

T0 = datetime(2026, 9, 17, 10, 0)


def fac_params(*listings: dict, key: str = "fake-fac", complete: bool = True, fetch: list[str] | None = None) -> dict:
    return {
        "fetch": fetch or [],
        "facilities": [{"facility_key": key, "complete_catalog": complete, "listings": list(listings)}],
    }


def page_handler(request: httpx.Request) -> httpx.Response:
    return httpx.Response(200, text=f"page {request.url.path}", headers={"content-type": "text/html"})


@register("test_kv_writer")
class KvWriterAdapter(Adapter):
    DENYLIST = [r"/private"]

    def collect(self, client, now):
        count = (self.kv.get(self.kv_key("runs")) or 0) + 1
        self.kv.set(self.kv_key("runs"), count)
        client.get(self.params["url"])
        return SourceResult(self.source_key, [], list(client.fetches))


@register("test_wrong_type")
class WrongTypeAdapter(Adapter):
    def collect(self, client, now):
        return {"not": "a SourceResult"}


def test_successful_run_persists_everything(fake_source, session_factory, make_client, notifier):
    fake_source(params=fac_params({"external_id": "u1", "available": True, "price_nok": 1000},
                                  {"external_id": "u2", "available": False, "price_nok": 1200},
                                  fetch=["https://example.test/page"]))
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, client=make_client(page_handler), notifier=notifier)
    assert isinstance(outcome, RunOutcome)
    assert (outcome.status, outcome.listings_count, outcome.events_count, outcome.requests_count) == ("ok", 2, 1, 1)
    assert outcome.bytes_total == len(b"page /page") and outcome.error_text is None
    with session_factory() as s:
        run = s.get(ScrapeRun, outcome.run_id)
        assert (run.status, run.trigger, run.started_at, run.listings_count, run.requests_count) == ("ok", "cli", T0, 2, 1)
        assert run.finished_at >= T0 and run.warnings is None
        assert s.scalar(select(func.count()).select_from(RawPayload)) == 1
        assert s.scalar(select(Event.type)) == "baseline"
        assert s.scalar(select(func.count()).select_from(FacilitySnapshotRow)) == 1
    assert notifier.messages == []


def test_second_run_emits_change_events(fake_source, set_source_params, session_factory, make_client, notifier):
    fake_source(params=fac_params({"external_id": "u1", "available": False, "price_nok": 1000}))
    run_source(session_factory, "fake-src", "schedule", now=T0, client=make_client(page_handler), notifier=notifier)
    set_source_params("fake-src", fac_params({"external_id": "u1", "available": True, "price_nok": 1100}))
    outcome = run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=2),
                         client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "ok"
    assert [e.type for e in outcome_events(session_factory, outcome.run_id)] == ["became_available", "price_changed"]


def outcome_events(session_factory, run_id):
    with session_factory() as s:
        return s.scalars(select(Event).where(Event.run_id == run_id).order_by(Event.id)).all()


@pytest.mark.parametrize(
    ("error", "status", "prefix"),
    [
        ("blocked", "blocked", "blocked:"),
        ("layout", "failed", "layout changed:"),
        ("forbidden", "failed", "forbidden request:"),
        ("error", "failed", "source error:"),
        ("crash", "failed", "unexpected RuntimeError"),
    ],
)
def test_exceptions_map_to_status(fake_source, session_factory, make_client, notifier, error, status, prefix):
    fake_source(params={"raise": error, "fetch": ["https://example.test/x"]})
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, client=make_client(page_handler), notifier=notifier)
    assert outcome.status == status and outcome.error_text.startswith(prefix)
    assert outcome.requests_count == 1  # fetches before the error are still recorded
    with session_factory() as s:
        run = s.get(ScrapeRun, outcome.run_id)
        assert run.status == status and run.error_text.startswith(prefix) and run.finished_at is not None
        assert s.scalar(select(func.count()).select_from(RawPayload)) == 1
        assert s.scalar(select(func.count()).select_from(FacilitySnapshotRow)) == 0
    if error == "crash":
        assert "Traceback" in outcome.error_text
    # blocked alerts immediately; a single failure does not
    assert len(notifier.messages) == (1 if status == "blocked" else 0)


def test_failure_alert_after_two_runs_and_recovery(fake_source, set_source_params, session_factory, make_client, notifier):
    fake_source(params={"raise": "error"})
    run_source(session_factory, "fake-src", "schedule", now=T0, client=make_client(page_handler), notifier=notifier)
    assert notifier.messages == []
    run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(minutes=30), client=make_client(page_handler), notifier=notifier)
    assert len(notifier.messages) == 1 and "run_failed" in notifier.messages[0]
    set_source_params("fake-src", fac_params({"external_id": "u1"}))
    outcome = run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=1), client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "ok"
    assert len(notifier.messages) == 2 and "RECOVERED run_failed" in notifier.messages[1]
    with session_factory() as s:
        assert s.scalar(select(Alert.resolved_at)) == T0 + timedelta(hours=1)


def test_unknown_adapter_fails_run(fake_source, session_factory, notifier):
    fake_source(adapter="does_not_exist")
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, notifier=notifier)
    assert outcome.status == "failed" and "unknown adapter 'does_not_exist'" in outcome.error_text


def test_wrong_result_type_fails_run(fake_source, session_factory, notifier):
    fake_source(adapter="test_wrong_type")
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, notifier=notifier)
    assert outcome.status == "failed" and "expected SourceResult" in outcome.error_text


def test_unknown_source_and_bad_trigger_raise(session_factory):
    with pytest.raises(KeyError, match="unknown source"):
        run_source(session_factory, "nope", "cli", now=T0)
    with pytest.raises(ValueError, match="trigger"):
        run_source(session_factory, "nope", "cron", now=T0)


def test_partial_when_facility_missing(fake_source, session_factory, make_client, notifier):
    fake_source(facilities=["fake-fac", "fake-fac-2"], params=fac_params({"external_id": "u1"}))
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "partial"
    assert outcome.warnings == ["facility fake-fac-2 expected but not returned by adapter"]
    with session_factory() as s:
        assert s.get(ScrapeRun, outcome.run_id).warnings == outcome.warnings


def test_anomaly_status_and_alert(fake_source, set_source_params, session_factory, make_client, notifier):
    fake_source(facilities=[{"key": "fake-fac", "min_listings_expected": 2}],
                params=fac_params({"external_id": "u1"}, {"external_id": "u2"}))
    assert run_source(session_factory, "fake-src", "schedule", now=T0, client=make_client(page_handler), notifier=notifier).status == "ok"
    set_source_params("fake-src", fac_params({"external_id": "u1"}))
    outcome = run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=1), client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "anomaly"
    assert len(notifier.messages) == 1 and "anomaly" in notifier.messages[0] and "fake-fac" in notifier.messages[0]
    set_source_params("fake-src", fac_params({"external_id": "u1"}, {"external_id": "u2"}))
    outcome = run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=2), client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "ok" and "RECOVERED anomaly" in notifier.messages[-1]


def test_adapter_warnings_are_stored(fake_source, session_factory, make_client, notifier):
    params = fac_params({"external_id": "u1"})
    params["warnings"] = ["extras endpoint skipped"]
    fake_source(params=params)
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "ok" and outcome.warnings == ["extras endpoint skipped"]


def test_injected_client_gets_adapter_denylist_and_db_kv(fake_source, session_factory, make_client, notifier):
    fake_source(adapter="test_kv_writer", facilities=[], params={"url": "https://example.test/private/data"})
    outcome = run_source(session_factory, "fake-src", "cli", now=T0, client=make_client(page_handler), notifier=notifier)
    assert outcome.status == "failed" and outcome.error_text.startswith("forbidden request:")
    with session_factory() as s:
        assert s.get(AppKV, "adapter:fake-src:runs").value == 1


def test_dry_run_uses_registry_and_touches_no_db(tmp_path, make_client):
    registry = {
        "districts": [{"key": "d", "name_ru": "D"}],
        "operators": [{"key": "o", "name": "O"}],
        "sources": [
            {
                "key": "dry",
                "adapter": "fake",
                "base_interval_min": 60,
                "peak_interval_min": 60,
                "params": fac_params(
                    {"external_id": "u1", "available_from": "2026-10-01", "extra": {"code": "A-1"}},
                    key="dry-fac",
                    fetch=["https://example.test/p"],
                ),
            }
        ],
        "facilities": [{"key": "dry-fac", "operator": "o", "source": "dry", "name": "Dry", "district": "d"}],
    }
    path = tmp_path / "reg.yaml"
    path.write_text(yaml.safe_dump(registry), encoding="utf-8")
    data = run_source(None, "dry", "cli", now=T0, client=make_client(page_handler), dry_run=True, registry_path=path)
    assert isinstance(data, dict)
    listing = data["facilities"][0]["listings"][0]
    assert listing["available_from"] == "2026-10-01" and listing["extra"] == {"code": "A-1"}
    assert data["fetches"][0]["body_size"] == len(b"page /p") and "body" not in data["fetches"][0]
    json.dumps(data)


def test_source_result_serialisation():
    result = SourceResult(
        "s",
        [FacilitySnapshot("f", [ListingObs("x", "unit", "X", "container", available_from=date(2026, 10, 1))], False, {"n": 1})],
        [FetchRecord("https://a", "GET", 200, 12, "ab" * 32, b"body", "text/html")],
        ["w"],
    )
    data = source_result_to_dict(result)
    assert data["fetches"][0] == {
        "url": "https://a", "method": "GET", "status_code": 200, "elapsed_ms": 12,
        "content_sha256": "ab" * 32, "content_type": "text/html", "body_size": 4,
    }
    assert json.loads(source_result_to_json(result)) == data
    assert result.fetches[0].body == b"body"  # original untouched


def test_accepted_zero_listing_anomaly_is_not_reported_recovered(fake_source, set_source_params, session_factory, make_client, notifier):
    """ANOMALY-FALSE-RECOVERY: once the 0-listing condition is accepted, nothing is present before the
    next run, so the guard no longer holds; the alert must stay open until listings come back."""
    fake_source(params=fac_params({"external_id": "u1", "available": True}, complete=False))
    run = lambda hours: run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=hours),  # noqa: E731
                                   client=make_client(page_handler), notifier=notifier)
    assert run(0).status == "ok"
    set_source_params("fake-src", fac_params(complete=False))
    assert [run(h).status for h in (1, 2, 3, 4, 5)] == ["anomaly", "anomaly", "ok", "ok", "ok"]
    assert not any("RECOVERED" in m for m in notifier.messages)
    with session_factory() as s:
        assert s.scalar(select(Alert).where(Alert.fingerprint == "anomaly:fake-fac")).resolved_at is None
    set_source_params("fake-src", fac_params({"external_id": "u1", "available": True}, complete=False))
    assert run(6).status == "ok"
    assert "RECOVERED anomaly" in notifier.messages[-1]


def test_missing_facility_alerts_after_two_runs_and_recovers(fake_source, set_source_params, session_factory, make_client, notifier):
    """F4 / PARTIAL-SILENT: an active facility the adapter stops returning must raise an alert."""
    both = fac_params({"external_id": "u1"})
    both["facilities"].append({"facility_key": "fake-fac-2", "listings": [{"external_id": "v1"}]})
    fake_source(facilities=["fake-fac", "fake-fac-2"], params=both)
    run = lambda hours: run_source(session_factory, "fake-src", "schedule", now=T0 + timedelta(hours=hours),  # noqa: E731
                                   client=make_client(page_handler), notifier=notifier)
    assert run(0).status == "ok"
    set_source_params("fake-src", fac_params({"external_id": "u1"}))
    assert run(1).status == "partial" and notifier.messages == []
    set_source_params("fake-src", {**fac_params({"external_id": "u1"}), "raise": "error"})
    assert run(2).status == "failed"  # a failed run says nothing about the facility
    set_source_params("fake-src", fac_params({"external_id": "u1"}))
    assert run(3).status == "partial"
    assert len(notifier.messages) == 1
    assert "missing_facility" in notifier.messages[0] and "fake-fac-2" in notifier.messages[0]
    set_source_params("fake-src", both)
    assert run(4).status == "ok"
    assert "RECOVERED missing_facility" in notifier.messages[-1]
