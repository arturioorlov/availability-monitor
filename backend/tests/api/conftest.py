"""API test fixtures with synthetic snapshots in SQLite."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import importlib
import sys

import pytest
from fastapi.testclient import TestClient

import storagemon

from storagemon.adapters.base import FacilitySnapshot, ListingObs, SourceResult
from storagemon.api.app import create_app
from storagemon.api.deps import get_now
from storagemon.config import Settings
from storagemon.db.models import AppKV, ScrapeRun
from storagemon.db.session import SessionFactory, session_scope
from storagemon.ingest import ingest_source_result

T0 = datetime(2026, 9, 17, 8, 0)
NOW = T0 + timedelta(hours=5)


def oslo(dt: datetime) -> str:
    """Expected API rendering of a naive-UTC datetime in the CEST period (+02:00)."""
    return (dt + timedelta(hours=2)).isoformat() + "+02:00"


def obs(external_id: str, **kw: Any) -> ListingObs:
    kw.setdefault("granularity", "type")
    kw.setdefault("name", f"Unit {external_id}")
    kw.setdefault("category", "indoor_heated")
    return ListingObs(external_id=external_id, **kw)


def snap(facility_key: str, *listings: ListingObs, complete: bool = True, meta: dict | None = None) -> FacilitySnapshot:
    return FacilitySnapshot(facility_key=facility_key, listings=list(listings), complete_catalog=complete, meta=meta or {})


def record_run(
    session_factory: SessionFactory,
    source_key: str,
    started_at: datetime,
    snapshots: Iterable[FacilitySnapshot] = (),
    status: str = "ok",
    error_text: str | None = None,
    trigger: str = "schedule",
) -> int:
    with session_scope(session_factory) as s:
        run = ScrapeRun(source_key=source_key, trigger=trigger, started_at=started_at, status="running")
        s.add(run)
        s.flush()
        run_id = run.id
    snapshots = list(snapshots)
    listings = 0
    if snapshots:
        result = ingest_source_result(session_factory, run_id, SourceResult(source_key, snapshots, []), started_at)
        listings = result.listings_count
    with session_scope(session_factory) as s:
        run = s.get(ScrapeRun, run_id)
        run.status = status
        run.finished_at = started_at + timedelta(seconds=12.5)
        run.requests_count = 2
        run.bytes_total = 2048
        run.listings_count = listings
        run.error_text = error_text
    return run_id


@pytest.fixture(autouse=True)
def _unimport_scheduler():
    """Un-import ``storagemon.scheduler`` if API code imported it during the test.

    Same reason as the ``sched`` fixture in tests/test_scheduler.py: tests/test_cli.py fakes
    sys.modules["storagemon.scheduler"], but ``import storagemon.scheduler as m`` prefers the
    package attribute, so a real module left behind would leak into that test.
    """
    was_loaded = "storagemon.scheduler" in sys.modules
    yield
    if not was_loaded:
        module = sys.modules.pop("storagemon.scheduler", None)
        if module is not None and getattr(storagemon, "scheduler", None) is module:
            delattr(storagemon, "scheduler")


@pytest.fixture
def scheduler_module():
    """The real scheduler module for contract tests (un-imported afterwards by the autouse fixture)."""
    return importlib.import_module("storagemon.scheduler")


@dataclass
class ApiData:
    session_factory: SessionFactory
    runs: dict[str, int]


@pytest.fixture
def api_data(session_factory: SessionFactory, fake_source) -> ApiData:
    source = fake_source(facilities=["fixture-facility"], source_key="fixture-source")
    initial = [
        obs(f"unit-{n}", size_m2=5.0, price_nok=1000, status="available", available=True)
        for n in range(8)
    ]
    updated = [
        obs(f"unit-{n}", size_m2=5.0, price_nok=1200, status="available", available=True)
        for n in range(8)
    ]
    baseline = record_run(session_factory, source, T0, [snap("fixture-facility", *initial)])
    changed = record_run(
        session_factory, source, T0 + timedelta(hours=1), [snap("fixture-facility", *updated)]
    )
    with session_scope(session_factory) as session:
        session.add(AppKV(key="scheduler_heartbeat", value={"pid": 1}, updated_at=NOW - timedelta(seconds=60)))
    return ApiData(session_factory, {"baseline": baseline, "changed": changed})


@pytest.fixture
def make_api() -> Callable[..., TestClient]:
    def factory(session_factory: SessionFactory | None = None, settings: Settings | None = None,
                now: datetime | None = NOW) -> TestClient:
        app = create_app(settings=settings, session_factory=session_factory)
        if now is not None:
            app.dependency_overrides[get_now] = lambda: now
        return TestClient(app)

    return factory


@pytest.fixture
def api(api_data: ApiData, make_api: Callable[..., TestClient]) -> TestClient:
    return make_api(api_data.session_factory)
