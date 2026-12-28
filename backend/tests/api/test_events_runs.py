import pytest
from sqlalchemy.exc import IntegrityError

from storagemon.api.routers import runs as runs_router
from storagemon.db.models import AppKV, Source
from storagemon.db.session import session_scope


@pytest.mark.parametrize(
    ("params", "status"),
    [
        ({"type": "nonsense"}, 422),
        ({"severity": "critical"}, 422),
        ({"limit": 0}, 422),
        ({"limit": 1001}, 422),
        ({"offset": -1}, 422),
        ({"from": "17.09.2026"}, 422),
        ({"facility": "nope"}, 404),
        ({"district": "nope"}, 404),
    ],
)
def test_events_invalid_params(api, params, status):
    assert api.get("/api/events", params=params).status_code == status


def kv_value(session_factory, key: str):
    with session_factory() as s:
        row = s.get(AppKV, key)
        return None if row is None else row.value


def test_request_run_enqueues_and_dedupes(api, api_data):
    sf = api_data.session_factory
    resp = api.post("/api/sources/fixture-source/run")
    assert resp.status_code == 202
    assert resp.json() == {"source_key": "fixture-source", "queued": True, "pending": ["fixture-source"],
                           "detail": "run requested; the scheduler picks it up on its next tick"}
    assert kv_value(sf, "run_requests") == ["fixture-source"]

    again = api.post("/api/sources/fixture-source/run")
    assert again.status_code == 202 and again.json()["queued"] is False
    assert kv_value(sf, "run_requests") == ["fixture-source"]

    sources = api.get("/api/sources").json()
    assert sources[0]["key"] == "fixture-source" and sources[0]["run_requested"]


def test_request_run_unknown_source_404(api, api_data):
    resp = api.post("/api/sources/nope/run")
    assert resp.status_code == 404
    assert kv_value(api_data.session_factory, "run_requests") is None


def test_request_run_disabled_source_409(api, api_data):
    with session_scope(api_data.session_factory) as s:
        s.get(Source, "fixture-source").enabled = False
    resp = api.post("/api/sources/fixture-source/run")
    assert resp.status_code == 409 and "disabled" in resp.json()["detail"]
    assert kv_value(api_data.session_factory, "run_requests") is None


def test_request_run_retries_once_on_concurrent_insert(api, api_data, monkeypatch):
    real = runs_router._enqueue
    calls: list[int] = []

    def flaky(session, source_key, now):
        calls.append(1)
        if len(calls) == 1:
            raise IntegrityError("INSERT app_kv", {}, Exception("duplicate key run_requests"))
        return real(session, source_key, now)

    monkeypatch.setattr(runs_router, "_enqueue", flaky)
    resp = api.post("/api/sources/fixture-source/run")
    assert resp.status_code == 202 and resp.json()["queued"] is True and len(calls) == 2
    assert kv_value(api_data.session_factory, "run_requests") == ["fixture-source"]


def test_scheduler_reads_and_clears_api_run_requests(api, api_data, scheduler_module):
    scheduler = scheduler_module
    sf = api_data.session_factory
    api.post("/api/sources/fixture-source/run")
    assert [scheduler.request_source_key(i) for i in scheduler.pending_run_requests(sf)] == ["fixture-source"]
    assert scheduler.remove_run_requests(sf, {"fixture-source"}) == 1
    assert scheduler.pending_run_requests(sf) == []
