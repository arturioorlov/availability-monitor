import csv
import io
from datetime import timedelta
from typing import get_args

import pytest
from sqlalchemy import func, select

from storagemon.api import schemas
from storagemon.api.deps import parse_time_bound
from storagemon.api.routers import export
from storagemon.db.models import MANUAL_METHODS, RUN_STATUSES, SEVERITIES, ManualObservation
from storagemon.events import EVENT_TYPES

from .conftest import NOW, T0, oslo


VALID = {
    "facility_key": "fixture-facility",
    "observed_on": "2026-09-15",
    "method": "call",
    "summary": "3 modules free",
    "availability_text": "3 of 31 modules free, 2 from October",
    "prices": [{"size_m2": 40, "price_nok": 4500}],
    "capacity_units": 31,
    "capacity_m2": 1300.5,
    "notes": "spoke to the manager",
}


def test_manual_observation_create_and_list(api, api_data):
    resp = api.post("/api/manual-observations", json=VALID)
    assert resp.status_code == 201
    created = resp.json()
    assert created["facility_key"] == "fixture-facility"
    assert created["facility_name"] == "fixture-facility"
    assert created["prices"] == [{"size_m2": 40, "price_nok": 4500}]
    assert created["created_at"] == oslo(NOW) and created["observed_on"] == "2026-09-15"

    with api_data.session_factory() as s:
        row = s.get(ManualObservation, created["id"])
        assert row.method == "call" and row.capacity_units == 31 and row.created_at == NOW

    listed = api.get("/api/manual-observations").json()
    assert listed["total"] == 1 and listed["items"][0] == created


def test_manual_observation_defaults_observed_on_to_oslo_today(api_data, make_api):
    # 22:30 UTC on the 17th is already the 18th in Oslo
    client = make_api(api_data.session_factory, now=T0.replace(hour=22, minute=30))
    body = {"facility_key": "fixture-facility", "method": "visit", "summary": "gate locked"}
    created = client.post("/api/manual-observations", json=body).json()
    assert created["observed_on"] == "2026-09-18"
    assert created["prices"] is None and created["capacity_units"] is None


def test_manual_observation_unknown_facility_422(api, api_data):
    resp = api.post("/api/manual-observations", json=VALID | {"facility_key": "nope"})
    assert resp.status_code == 422
    [error] = resp.json()["detail"]
    assert error["loc"] == ["body", "facility_key"] and "nope" in error["msg"]
    with api_data.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(ManualObservation)) == 0


@pytest.mark.parametrize(
    "patch",
    [
        {"method": "telepathy"},
        {"summary": ""},
        {"summary": "x" * 501},
        {"capacity_units": -1},
        {"observed_on": "15.09.2026"},
        {"unexpected": 1},
    ],
)
def test_manual_observation_validation(api, patch):
    assert api.post("/api/manual-observations", json=VALID | patch).status_code == 422


def test_manual_observation_missing_required(api):
    assert api.post("/api/manual-observations", json={"facility_key": "fixture-facility"}).status_code == 422


def test_export_streams_in_chunks(api, monkeypatch):
    monkeypatch.setattr(export, "CHUNK_SIZE", 2)
    with api.stream("GET", "/api/export/observations.csv") as resp:
        chunks = [chunk for chunk in resp.iter_text() if chunk]
    rows = list(csv.DictReader(io.StringIO("".join(chunks))))
    assert len(rows) == 16
    assert [int(r["observation_id"]) for r in rows] == list(range(1, 17))


def test_export_empty_result_has_header_only(api):
    resp = api.get("/api/export/observations.csv", params={"from": "2030-01-01"})
    assert resp.status_code == 200
    assert resp.text.strip() == ",".join(export.HEADER)


def test_literals_match_constants():
    assert get_args(schemas.EventType) == EVENT_TYPES
    assert get_args(schemas.Severity) == SEVERITIES
    assert get_args(schemas.RunStatus) == RUN_STATUSES
    assert get_args(schemas.ManualMethod) == MANUAL_METHODS


def test_parse_time_bound():
    assert parse_time_bound(None, name="from") is None
    assert parse_time_bound("  ", name="from") is None
    assert parse_time_bound("2026-09-17", name="from") == T0.replace(hour=0) - timedelta(hours=2)
    end = parse_time_bound("2026-09-17", name="to", end=True)
    assert end == T0.replace(hour=21, minute=59, second=59, microsecond=999999)
    assert parse_time_bound("2026-12-01T12:00", name="from") == T0.replace(month=12, day=1, hour=11)  # CET
    assert parse_time_bound("2026-09-17T08:00:00Z", name="from") == T0
    assert parse_time_bound("2026-09-17T10:00:00 02:00", name="from") == T0
    assert parse_time_bound("2026-09-17 10:00", name="from") == T0


@pytest.mark.parametrize("field", ["availability_text", "notes"])
def test_manual_observation_text_fits_mariadb_text_column(api, api_data, field):
    """F9: TEXT holds 65,535 bytes on MariaDB (STRICT mode -> DataError/HTTP 500 above that; SQLite accepts)."""
    limit = schemas.MANUAL_TEXT_MAX
    assert len(("😀" * limit).encode("utf-8")) <= 65_535  # even 4-byte text fits
    assert api.post("/api/manual-observations", json=VALID | {field: "x" * (limit + 1)}).status_code == 422
    assert api.post("/api/manual-observations", json=VALID | {field: "😀" * limit}).status_code == 201
