from contextlib import contextmanager
from datetime import timedelta

from sqlalchemy import event

from storagemon.db.models import AppKV
from storagemon.db.session import make_engine, make_session_factory, session_scope

from .conftest import NOW, T0, obs, oslo, record_run, snap


@contextmanager
def count_queries(session_factory):
    engine = session_factory.kw["bind"]
    statements: list[str] = []

    def listener(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", listener)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", listener)


def test_health_ok(api):
    body = api.get("/api/health").json()
    assert body["status"] == "ok" and body["db_ok"] is True and body["scheduler_alive"] is True
    assert body["checked_at"] == oslo(NOW)
    assert body["scheduler_heartbeat_age_s"] == 60.0
    by_key = {s["key"]: s for s in body["sources"]}
    assert len(by_key) == 1
    assert by_key["fixture-source"] == {"key": "fixture-source", "enabled": True, "last_run_status": "ok",
                               "last_run_at": oslo(T0 + timedelta(hours=1))}
    assert "error_text" not in by_key["fixture-source"]


def test_health_degraded_without_fresh_heartbeat(api_data, make_api):
    client = make_api(api_data.session_factory, now=NOW + timedelta(minutes=10))
    body = client.get("/api/health").json()
    assert body["status"] == "degraded" and body["scheduler_alive"] is False
    with session_scope(api_data.session_factory) as s:
        s.get(AppKV, "scheduler_heartbeat").value = {"state": "stopped"}
    body = make_api(api_data.session_factory).get("/api/health").json()
    assert body["status"] == "degraded" and body["scheduler_heartbeat_age_s"] == 60.0
    with session_scope(api_data.session_factory) as s:
        s.delete(s.get(AppKV, "scheduler_heartbeat"))
    body = make_api(api_data.session_factory).get("/api/health").json()
    assert body["status"] == "degraded" and body["scheduler_heartbeat_age_s"] is None


def test_health_503_when_database_unreachable(tmp_path, make_api):
    engine = make_engine(f"sqlite:///{(tmp_path / 'missing-dir' / 'x.db').as_posix()}")
    resp = make_api(make_session_factory(engine)).get("/api/health")
    assert resp.status_code == 503
    assert resp.json()["status"] == "error" and resp.json()["db_ok"] is False


def test_overview_and_facilities_use_constant_queries(api, api_data):
    sf = api_data.session_factory
    with count_queries(sf) as few:
        api.get("/api/overview")
    for day in range(1, 4):  # more history must not add queries
        record_run(
            sf, "fixture-source", T0 + timedelta(days=day),
            [snap("fixture-facility", obs("unit-0", price_nok=1200 + day), complete=False)],
        )
    with count_queries(sf) as more:
        api.get("/api/overview")
    assert len(few) == len(more) <= 6
    with count_queries(sf) as facility_queries:
        assert api.get("/api/facilities").status_code == 200
    assert len(facility_queries) <= 4


def test_facility_unknown_404(api):
    resp = api.get("/api/facilities/nope")
    assert resp.status_code == 404 and "nope" in resp.json()["detail"]
    assert api.get("/api/facilities/nope/timeseries").status_code == 404


def test_health_degraded_when_scheduler_loop_makes_no_progress(api_data, make_api):
    """HEARTBEAT-MASKS-HANG: a fresh heartbeat row alone does not prove the loop is running sources."""
    with session_scope(api_data.session_factory) as s:
        s.get(AppKV, "scheduler_heartbeat").value = {"state": "running", "progress_at": (NOW - timedelta(minutes=61)).isoformat()}
    body = make_api(api_data.session_factory).get("/api/health").json()
    assert body["status"] == "degraded" and body["scheduler_alive"] is False
    assert body["scheduler_heartbeat_age_s"] == 60.0 and body["scheduler_progress_at"] == oslo(NOW - timedelta(minutes=61))
    with session_scope(api_data.session_factory) as s:
        s.get(AppKV, "scheduler_heartbeat").value = {"state": "running", "progress_at": (NOW - timedelta(minutes=5)).isoformat()}
    body = make_api(api_data.session_factory).get("/api/health").json()
    assert body["status"] == "ok" and body["scheduler_alive"] is True
