"""Dashboard session auth (dashboard spec §5.1): login/logout/me, cookie OR Basic, challenge rules,
brute-force lockout, CSRF guard."""

import base64
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from storagemon.api import auth as auth_module
from storagemon.api.app import create_app
from storagemon.api.auth import (
    SESSION_COOKIE,
    LoginLimiter,
    client_ip,
    issue_session_token,
    verify_session_token,
)
from storagemon.api.deps import get_now
from storagemon.config import Settings

from .conftest import NOW

USER, PASSWORD = "dash", "dummy-password-é"
SETTINGS = Settings(_env_file=None, api_basic_user=USER, api_basic_password=PASSWORD, session_secret="dummy-session-key")
BROWSER = {"Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin"}


def basic(user: str, password: str) -> dict[str, str]:
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()}


class Clock:
    def __init__(self) -> None:
        self.now = NOW

    def advance(self, **delta: float) -> None:
        self.now += timedelta(**delta)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def build(api_data, clock):
    def factory(
        settings: Settings = SETTINGS,
        client: tuple[str, int] = ("testclient", 50000),
        base_url: str = "http://testserver",
    ) -> TestClient:
        app = create_app(settings=settings, session_factory=api_data.session_factory)
        app.dependency_overrides[get_now] = lambda: clock.now
        return TestClient(app, client=client, base_url=base_url)

    return factory


@pytest.fixture
def web(build) -> TestClient:
    """Plain-http client: nothing in the request says https, so it also proves ``Secure`` is not sniffed."""
    return build()


@pytest.fixture
def https_web(build) -> TestClient:
    """https client, like production: needed whenever a test reuses the cookie jar, because httpx
    (like a browser) refuses to store a ``Secure`` cookie received over http."""
    return build(base_url="https://testserver")


def login(client: TestClient, user: str = USER, password: str = PASSWORD, **headers: str):
    return client.post("/api/auth/login", json={"username": user, "password": password}, headers=headers or None)


def cookie_header(token: str) -> dict[str, str]:
    return {"Cookie": f"{SESSION_COOKIE}={token}"}


# --- login / cookie ------------------------------------------------------------------------------
def test_login_sets_session_cookie_that_grants_access(https_web):
    assert https_web.get("/api/overview", headers=BROWSER).status_code == 401
    resp = login(https_web)
    assert resp.status_code == 200
    assert resp.json() == {"username": USER, "auth_enabled": True}
    assert resp.headers["cache-control"] == "no-store"
    set_cookie = resp.headers["set-cookie"]
    assert set_cookie.startswith(f"{SESSION_COOKIE}=")
    lowered = set_cookie.lower()
    for attribute in ("httponly", "samesite=lax", "path=/", "max-age=2592000"):
        assert attribute in lowered
    assert "secure" in lowered  # auth configured = production, never sniffed per request
    for path in ("/api/overview", "/api/analytics/summary", "/api/openapi.json"):
        assert https_web.get(path, headers=BROWSER).status_code == 200, path
    assert https_web.get("/api/auth/me").json() == {"username": USER, "auth_enabled": True}


@pytest.mark.parametrize("headers", [{"X-Forwarded-Proto": "https"}, {"Origin": "https://dashboard.example.test"}])
def test_login_cookie_is_secure_behind_https(web, headers):
    resp = login(web, **headers)
    assert resp.status_code == 200
    assert "secure" in resp.headers["set-cookie"].lower()


def test_renewed_cookie_keeps_secure_without_origin_or_forwarded_proto(web, clock):
    """Regression: the renewal runs on a same-origin GET, so there is no transport to sniff.

    Browsers send no ``Origin`` on a same-origin GET and Apache's mod_proxy_http sends no
    ``X-Forwarded-Proto``, so deriving ``secure=`` from the request downgraded the 30-day cookie to
    non-Secure at the first renewal (~day 15).
    """
    token = issue_session_token(SETTINGS, USER, clock.now)
    clock.advance(days=20)
    renewed = web.get("/api/auth/me", headers=cookie_header(token))
    assert renewed.status_code == 200
    set_cookie = renewed.headers["set-cookie"].lower()
    assert set_cookie.startswith(f"{SESSION_COOKIE}=") and "secure" in set_cookie


def test_session_cookie_secure_can_be_turned_off_for_plain_http(build):
    """Escape hatch for dev over plain http from another host (a phone on the LAN)."""
    settings = Settings(
        api_basic_user=USER, api_basic_password=PASSWORD, session_secret="x", session_cookie_secure=False
    )
    client = build(settings)
    assert "secure" not in login(client, **{"X-Forwarded-Proto": "https"}).headers["set-cookie"].lower()
    assert "secure" not in client.post("/api/auth/logout").headers["set-cookie"].lower()


@pytest.mark.parametrize("headers,expected", [({"X-Forwarded-Proto": "https"}, True), ({}, False)])
def test_logout_cookie_follows_the_transport_when_auth_is_disabled(build, headers, expected):
    """Without ``API_BASIC_*`` (dev) there is no production signal, so the transport decides."""
    client = build(Settings())
    set_cookie = client.post("/api/auth/logout", headers=headers or None).headers["set-cookie"].lower()
    assert ("secure" in set_cookie) is expected


@pytest.mark.parametrize("user,password", [(USER, "wrong"), ("other", PASSWORD), ("", "")])
def test_login_rejects_bad_credentials_without_basic_challenge(web, user, password):
    resp = login(web, user, password)
    assert resp.status_code == 401
    assert "www-authenticate" not in resp.headers
    assert "set-cookie" not in resp.headers
    assert resp.json()["detail"] == "invalid username or password"


def test_login_validates_body(web):
    assert web.post("/api/auth/login", json={"username": USER}).status_code == 422
    assert web.post("/api/auth/login", json={"username": USER, "password": "x" * 2000}).status_code == 422


def test_logout_clears_cookie(https_web):
    login(https_web)
    assert https_web.get("/api/auth/me").status_code == 200
    resp = https_web.post("/api/auth/logout")
    assert resp.status_code == 200 and resp.json() == {"ok": True}
    set_cookie = resp.headers["set-cookie"].lower()
    assert set_cookie.startswith(f'{SESSION_COOKIE}=""') and "max-age=0" in set_cookie
    assert https_web.get("/api/auth/me", headers=BROWSER).status_code == 401


def test_me_accepts_basic_and_rejects_anonymous(web):
    assert web.get("/api/auth/me", headers=basic(USER, PASSWORD)).json() == {"username": USER, "auth_enabled": True}
    resp = web.get("/api/auth/me", headers=BROWSER)
    assert resp.status_code == 401 and "www-authenticate" not in resp.headers


def test_auth_disabled_login_and_me(build):
    client = build(Settings())
    assert client.get("/api/auth/me").json() == {"username": None, "auth_enabled": False}
    resp = login(client, "anyone", "anything")
    assert resp.status_code == 200 and resp.json() == {"username": None, "auth_enabled": False}
    assert "set-cookie" not in resp.headers


def test_me_renews_session_after_half_its_lifetime(web, clock):
    token = issue_session_token(SETTINGS, USER, clock.now)
    fresh = web.get("/api/auth/me", headers=cookie_header(token))
    assert fresh.status_code == 200 and "set-cookie" not in fresh.headers
    clock.advance(days=16)
    renewed = web.get("/api/auth/me", headers=cookie_header(token))
    assert renewed.status_code == 200 and renewed.headers["set-cookie"].startswith(f"{SESSION_COOKIE}=")
    clock.advance(days=15)  # 31 days after issue: expired
    assert web.get("/api/auth/me", headers={**BROWSER, **cookie_header(token)}).status_code == 401


# --- tokens --------------------------------------------------------------------------------------
def test_token_rejected_when_tampered_expired_or_credentials_change():
    token = issue_session_token(SETTINGS, USER, NOW)
    assert verify_session_token(SETTINGS, token, NOW).username == USER
    payload, signature = token.split(".")
    forged_payload = base64.urlsafe_b64encode(b'{"v":1,"u":"dash","iat":0,"exp":9999999999}').rstrip(b"=").decode()
    for bad in (
        f"{forged_payload}.{signature}",
        f"{payload}.{signature[:-2]}AA",
        payload,
        "",
        "a.b.c",
        f"{payload}.{signature}é",
        "x" * 5000,
    ):
        assert verify_session_token(SETTINGS, bad, NOW) is None, bad
    assert verify_session_token(SETTINGS, token, NOW + timedelta(days=30)) is None
    assert verify_session_token(SETTINGS, token, NOW + timedelta(days=29, hours=23)) is not None
    for changed in (
        Settings(api_basic_user=USER, api_basic_password="new-password", session_secret="dummy-session-key"),
        Settings(api_basic_user="dash2", api_basic_password=PASSWORD, session_secret="dummy-session-key"),
        Settings(api_basic_user=USER, api_basic_password=PASSWORD, session_secret="other-secret"),
    ):
        assert verify_session_token(changed, token, NOW) is None


def test_empty_session_secret_uses_one_ephemeral_secret_per_process(monkeypatch, caplog):
    monkeypatch.setattr(auth_module, "_ephemeral_secret", None)
    settings = Settings(api_basic_user=USER, api_basic_password=PASSWORD, session_secret="")
    with caplog.at_level("WARNING", logger="storagemon.api.auth"):
        token = issue_session_token(settings, USER, NOW)
        assert verify_session_token(settings, token, NOW) is not None
    assert sum("SESSION_SECRET is empty" in r.message for r in caplog.records) == 1
    monkeypatch.setattr(auth_module, "_ephemeral_secret", None)  # "restart"
    assert verify_session_token(settings, token, NOW) is None


def test_cookie_and_basic_are_alternatives(web):
    token = issue_session_token(SETTINGS, USER, NOW)
    # a stale Basic header does not spoil a valid cookie
    assert web.get("/api/overview", headers={**cookie_header(token), **basic(USER, "old")}).status_code == 200
    assert web.get("/api/overview", headers=basic(USER, PASSWORD)).status_code == 200
    resp = web.get("/api/overview", headers={**cookie_header("garbage.token"), **BROWSER})
    assert resp.status_code == 401 and "www-authenticate" not in resp.headers


# --- challenge rules -----------------------------------------------------------------------------
@pytest.mark.parametrize(
    "headers,challenged",
    [
        ({}, True),
        ({"User-Agent": "curl/8.0"}, True),
        (basic(USER, "wrong"), True),
        ({"Authorization": "Bearer abc"}, True),
        ({**BROWSER, **basic(USER, "wrong")}, True),
        (BROWSER, False),
        ({"Sec-Fetch-Mode": "navigate"}, False),
        ({"X-Requested-With": "XMLHttpRequest"}, False),
        ({"Origin": "https://dashboard.example.test"}, False),
        ({"Cookie": f"{SESSION_COOKIE}=expired.value"}, False),
    ],
)
def test_www_authenticate_only_for_non_browser_or_basic_requests(web, headers, challenged):
    resp = web.get("/api/events", headers=headers)
    assert resp.status_code == 401
    assert resp.json() == {"detail": "authentication required"}
    assert ("www-authenticate" in resp.headers) is challenged


# --- brute force ---------------------------------------------------------------------------------
def test_login_lockout_after_five_failures_with_exponential_backoff(web, clock):
    for _ in range(5):
        assert login(web, password="nope").status_code == 401
    locked = login(web)  # even the right password is not checked while locked
    assert locked.status_code == 429 and locked.headers["retry-after"] == "60"
    clock.advance(seconds=30)
    assert login(web).headers.get("retry-after") == "30"
    clock.advance(seconds=31)
    assert login(web, password="nope").status_code == 401  # 6th failure -> 2 min
    assert login(web).headers["retry-after"] == "120"
    clock.advance(seconds=121)
    assert login(web).status_code == 200  # success clears the counter
    for _ in range(4):
        assert login(web, password="nope").status_code == 401
    assert login(web).status_code == 200


def test_failures_expire_after_window(web, clock):
    for _ in range(4):
        login(web, password="nope")
    clock.advance(minutes=15)
    assert login(web, password="nope").status_code == 401  # the four old ones no longer count
    assert login(web, password="nope").status_code == 401
    assert login(web).status_code == 200


def test_basic_failures_share_the_lockout_but_cookies_keep_working(web):
    token = issue_session_token(SETTINGS, USER, NOW)
    for _ in range(5):
        assert web.get("/api/overview", headers=basic(USER, "guess")).status_code == 401
    assert web.get("/api/overview", headers=basic(USER, PASSWORD)).status_code == 429
    assert login(web).status_code == 429
    assert web.get("/api/overview", headers=cookie_header(token)).status_code == 200
    assert web.get("/api/overview").status_code == 401  # no credentials offered: plain 401


def test_lockout_is_per_forwarded_client_ip(build):
    proxied = build(client=("127.0.0.1", 40000))
    attacker = {"X-Forwarded-For": "192.0.2.9, 203.0.113.7"}  # left-most hop is client-supplied
    for _ in range(5):
        login(proxied, password="nope", **attacker)
    assert login(proxied, **attacker).status_code == 429
    assert login(proxied, **{"X-Forwarded-For": "192.0.2.9, 198.51.100.2"}).status_code == 200
    direct = build(client=("198.51.100.9", 40000))  # not a trusted proxy: header ignored
    for _ in range(5):
        login(direct, password="nope", **{"X-Forwarded-For": "192.0.2.4"})
    assert login(direct, **{"X-Forwarded-For": "192.0.2.8"}).status_code == 429


def test_client_ip_resolution():
    class Req:
        def __init__(self, host, xff=None):
            self.client = type("C", (), {"host": host})()
            self.headers = {"x-forwarded-for": xff} if xff else {}

    assert client_ip(Req("127.0.0.1", "10.0.0.1, 203.0.113.7")) == "203.0.113.7"
    assert client_ip(Req("127.0.0.1", "203.0.113.7, 127.0.0.1")) == "203.0.113.7"
    assert client_ip(Req("::1", "2001:db8::1")) == "2001:db8::1"
    assert client_ip(Req("127.0.0.1")) == "127.0.0.1"
    assert client_ip(Req("203.0.113.9", "192.0.2.1")) == "203.0.113.9"


def test_limiter_bounds_memory():
    limiter = LoginLimiter(max_clients=3)
    for i in range(10):
        for _ in range(30):
            limiter.record_failure(f"10.0.0.{i}", NOW)
    assert len(limiter._failures) == 3
    assert all(len(q) == 20 for q in limiter._failures.values())
    assert limiter.retry_after_s("10.0.0.9", NOW) == 15 * 60
    assert limiter.retry_after_s("10.0.0.0", NOW) == 0


# --- CSRF ----------------------------------------------------------------------------------------
def test_cookie_authenticated_cross_site_post_is_refused(web):
    token = issue_session_token(SETTINGS, USER, NOW)
    cookie = cookie_header(token)
    assert web.post("/api/sources/fixture-source/run", headers={**cookie, "Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert web.post("/api/sources/fixture-source/run", headers={**cookie, "Sec-Fetch-Site": "same-site"}).status_code == 403
    assert web.post("/api/sources/fixture-source/run", headers={**cookie, "Sec-Fetch-Site": "same-origin"}).status_code == 202
    assert web.post("/api/sources/fixture-source/run", headers=cookie).status_code == 202
    # cross-site GETs are harmless reads (SameSite=Lax sends the cookie only on top-level navigations)
    assert web.get("/api/overview", headers={**cookie, "Sec-Fetch-Site": "cross-site"}).status_code == 200
    # Basic auth is not a CSRF vector for browsers the way ambient cookies are
    headers = {**basic(USER, PASSWORD), "Sec-Fetch-Site": "cross-site"}
    assert web.post("/api/sources/fixture-source/run", headers=headers).status_code == 202


def test_auth_routes_are_public_and_documented(web):
    token = issue_session_token(SETTINGS, USER, NOW)
    paths = web.get("/api/openapi.json", headers=cookie_header(token)).json()["paths"]
    for path in ("/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/analytics/summary",
                 "/api/analytics/districts/timeseries", "/api/analytics/price-buckets"):
        assert path in paths
