import base64

import pytest

from storagemon.api.app import create_app
from storagemon.config import Settings, get_settings

PROTECTED_GETS = [
    "/api/districts",
    "/api/overview",
    "/api/facilities",
    "/api/facilities/fixture-facility",
    "/api/facilities/fixture-facility/timeseries",
    "/api/listings/1/history",
    "/api/events",
    "/api/prices",
    "/api/sources",
    "/api/runs",
    "/api/manual-observations",
    "/api/export/observations.csv",
    "/api/openapi.json",
    "/api/docs",
]


def basic(user: str, password: str) -> dict[str, str]:
    token = base64.b64encode(f"{user}:{password}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


@pytest.fixture
def secured(api_data, make_api):
    settings = Settings(api_basic_user="dash", api_basic_password="dummy-password-é")
    return make_api(api_data.session_factory, settings=settings)


def test_auth_disabled_allows_everything(api):
    for path in PROTECTED_GETS:
        assert api.get(path).status_code == 200, path
    assert api.post("/api/sources/fixture-source/run").status_code == 202


def test_auth_disabled_ignores_malformed_header(api):
    resp = api.get("/api/overview", headers={"Authorization": "Basic !!!not-base64"})
    assert resp.status_code == 200


def test_health_is_public_when_auth_enabled(secured):
    resp = secured.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["db_ok"] is True


@pytest.mark.parametrize("path", PROTECTED_GETS)
def test_protected_routes_require_credentials(secured, path):
    resp = secured.get(path)
    assert resp.status_code == 401
    assert resp.headers["www-authenticate"].startswith('Basic realm="storagemon"')
    assert secured.get(path, headers=basic("dash", "dummy-password-é")).status_code == 200


@pytest.mark.parametrize(
    "headers",
    [
        basic("dash", "wrong"),
        basic("other", "dummy-password-é"),
        basic("", ""),
        {"Authorization": "Bearer abc"},
        {"Authorization": "Basic !!!"},
        {"Authorization": "Basic " + base64.b64encode(b"no-colon").decode()},
    ],
)
def test_bad_credentials_rejected(secured, headers):
    assert secured.get("/api/overview", headers=headers).status_code == 401


def test_post_endpoints_require_credentials(secured, api_data):
    assert secured.post("/api/sources/fixture-source/run").status_code == 401
    body = {"facility_key": "fixture-facility", "method": "call", "summary": "full"}
    assert secured.post("/api/manual-observations", json=body).status_code == 401
    assert secured.post("/api/sources/fixture-source/run", headers=basic("dash", "dummy-password-é")).status_code == 202
    ok = secured.post("/api/manual-observations", json=body, headers=basic("dash", "dummy-password-é"))
    assert ok.status_code == 201


def test_only_password_set_still_enables_auth(api_data, make_api):
    client = make_api(api_data.session_factory, settings=Settings(api_basic_user="", api_basic_password="pw"))
    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/overview", headers=basic("", "pw")).status_code == 200


def test_settings_resolved_from_env_per_request(api_data, make_api, monkeypatch):
    client = make_api(api_data.session_factory)  # settings=None -> get_settings()
    assert client.get("/api/overview").status_code == 200
    monkeypatch.setenv("API_BASIC_USER", "envuser")
    monkeypatch.setenv("API_BASIC_PASSWORD", "envpw")
    get_settings.cache_clear()
    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/overview", headers=basic("envuser", "envpw")).status_code == 200
    assert client.get("/api/health").status_code == 200


def test_module_level_app_imports_without_database():
    from storagemon.api import app as app_module

    assert app_module.app.state.session_factory is None
    assert create_app().state.settings is None
