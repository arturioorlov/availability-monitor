import hashlib
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime

import httpx
import pytest

from storagemon.adapters.base import ForbiddenRequest, SourceBlocked, SourceError
from storagemon.http import PoliteClient, ensure_ok, parse_retry_after


def ok_handler(request: httpx.Request) -> httpx.Response:
    return httpx.Response(200, content=b'{"ok": true}', headers={"content-type": "application/json"})


def test_get_records_fetch(make_client):
    client = make_client(ok_handler)
    resp = client.get("https://example.test/api/list", params={"a": "1"})
    assert resp.json() == {"ok": True}
    [fetch] = client.fetches
    assert fetch.url == "https://example.test/api/list?a=1"
    assert fetch.method == "GET" and fetch.status_code == 200
    assert fetch.body == b'{"ok": true}'
    assert fetch.content_sha256 == hashlib.sha256(b'{"ok": true}').hexdigest()
    assert fetch.content_type == "application/json"
    assert fetch.elapsed_ms >= 0
    assert client.requests_count == 1 and client.bytes_total == len(b'{"ok": true}')


def test_user_agent_is_always_the_configured_one(make_client, settings):
    seen = []

    def handler(request):
        seen.append(request.headers["user-agent"])
        return httpx.Response(200)

    client = make_client(handler, headers={"User-Agent": "BrowserLie/1.0"})
    client.get("https://example.test/", headers={"user-agent": "Chrome/120"})
    assert seen == [settings.http_user_agent]


def test_post_form_data(make_client):
    captured = {}

    def handler(request):
        captured["body"] = request.content
        captured["ctype"] = request.headers["content-type"]
        return httpx.Response(200, text="<div></div>")

    client = make_client(handler)
    client.post("https://forms.example.test/searchresult.aspx", data={"t": "tok", "size": "0"})
    assert captured["body"] == b"t=tok&size=0"
    assert captured["ctype"] == "application/x-www-form-urlencoded"
    assert client.fetches[0].method == "POST"


def test_throttle_per_host(make_client, clock):
    client = make_client(ok_handler, min_interval_s=1.5)
    client.get("https://a.example/1")
    client.get("https://b.example/1")
    assert clock.sleeps == []
    client.get("https://a.example/2")
    assert clock.sleeps == [pytest.approx(1.5)]
    clock.advance(seconds=10)
    client.get("https://a.example/3")
    assert len(clock.sleeps) == 1


def test_throttle_adds_jitter(make_client, clock):
    client = make_client(ok_handler, min_interval_s=1.0, jitter=lambda: 0.4)
    client.get("https://a.example/1")
    client.get("https://a.example/2")
    assert clock.sleeps == [pytest.approx(1.4)]


def test_403_raises_blocked_without_retry(make_client):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(403, text="denied")

    client = make_client(handler)
    with pytest.raises(SourceBlocked):
        client.get("https://example.test/")
    assert len(calls) == 1
    assert client.fetches[0].status_code == 403


@pytest.mark.parametrize("status", [200, 503])
def test_cloudflare_challenge_is_blocked(make_client, status):
    client = make_client(lambda r: httpx.Response(status, headers={"cf-mitigated": "challenge"}))
    with pytest.raises(SourceBlocked, match="challenge"):
        client.get("https://site.example/")


def test_5xx_retried_then_ok(make_client, clock):
    responses = iter([httpx.Response(502), httpx.Response(200, text="ok")])
    client = make_client(lambda r: next(responses))
    assert client.get("https://example.test/").text == "ok"
    assert clock.sleeps == [2.0]
    assert [f.status_code for f in client.fetches] == [502, 200]


def test_5xx_exhausts_retries(make_client):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(500)

    client = make_client(handler, max_retries=2)
    with pytest.raises(SourceError, match="HTTP 500 after 3 attempts"):
        client.get("https://example.test/")
    assert len(calls) == 3


def test_429_honours_retry_after_with_cap(make_client, clock):
    responses = iter(
        [
            httpx.Response(429, headers={"retry-after": "7"}),
            httpx.Response(429, headers={"retry-after": "1000"}),
            httpx.Response(200),
        ]
    )
    client = make_client(lambda r: next(responses))
    client.get("https://example.test/")
    assert clock.sleeps == [7.0, 120.0]


def test_connect_error_retried(make_client, clock):
    state = {"n": 0}

    def handler(request):
        state["n"] += 1
        if state["n"] == 1:
            raise httpx.ConnectError("boom", request=request)
        return httpx.Response(200)

    client = make_client(handler)
    assert client.get("https://example.test/").status_code == 200
    assert clock.sleeps == [2.0]


def test_connect_error_exhausted_raises_source_error(make_client):
    def handler(request):
        raise httpx.ConnectError("down", request=request)

    client = make_client(handler, max_retries=1)
    with pytest.raises(SourceError, match="ConnectError"):
        client.get("https://example.test/")


def test_read_timeout_not_retried(make_client):
    calls = []

    def handler(request):
        calls.append(1)
        raise httpx.ReadTimeout("slow", request=request)

    client = make_client(handler)
    with pytest.raises(SourceError, match="ReadTimeout"):
        client.get("https://example.test/")
    assert len(calls) == 1


def test_404_is_returned_and_ensure_ok_raises(make_client):
    client = make_client(lambda r: httpx.Response(404))
    resp = client.get("https://example.test/missing")
    assert resp.status_code == 404
    with pytest.raises(SourceError, match="HTTP 404"):
        ensure_ok(resp)


@pytest.mark.parametrize(
    "url",
    [
        "https://listing.example.test/no/bestilling/?unit=1",
        "https://listing.example.test/bestilling",
        "https://shop.example/checkout",
        "https://shop.example/cart",
        "https://example.test/wp-login.php",
        "https://example.test/wp-admin/",
        "https://example.test/wp-admin/admin-ajax.php",
        "https://forms.example.test/SpaceIsAvailable.aspx",
        "https://listing.example.test/api/unit/unreserveunit",
    ],
)
def test_global_denylist_blocks_before_sending(make_client, url):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(200)

    client = make_client(handler)
    with pytest.raises(ForbiddenRequest):
        client.get(url)
    assert calls == [] and client.fetches == []


def test_adapter_denylist_and_allowlist(make_client):
    client = make_client(ok_handler, denylist=[r"/api/secret"], allowlist=[r"^https://api\.example\.test/cart-status$"])
    with pytest.raises(ForbiddenRequest):
        client.get("https://example.test/api/secret/1")
    # allowlist exempts from the global list ...
    assert client.get("https://api.example.test/cart-status").status_code == 200
    # ... but never from the adapter's own denylist
    client.set_rules(denylist=[r"cart-status"], allowlist=[r"cart-status"])
    with pytest.raises(ForbiddenRequest):
        client.get("https://api.example.test/cart-status")
    client.set_rules()
    with pytest.raises(ForbiddenRequest):
        client.get("https://api.example.test/cart-status")


def test_redirect_to_denied_url_is_blocked(make_client):
    def handler(request):
        if request.url.path == "/start":
            return httpx.Response(302, headers={"location": "https://example.test/login"})
        return httpx.Response(200)

    client = make_client(handler)
    with pytest.raises(ForbiddenRequest):
        client.get("https://example.test/start")


def test_redirects_are_followed(make_client):
    def handler(request):
        if request.url.path == "/old":
            return httpx.Response(301, headers={"location": "https://example.test/new"})
        return httpx.Response(200, text="new")

    client = make_client(handler)
    resp = client.get("https://example.test/old")
    assert resp.text == "new"
    assert client.fetches[-1].url == "https://example.test/new"


def test_non_read_methods_forbidden(make_client):
    client = make_client(ok_handler)
    with pytest.raises(ForbiddenRequest):
        client.request("PUT", "https://example.test/")
    with pytest.raises(ForbiddenRequest):
        client.request("DELETE", "https://example.test/")


def test_parse_retry_after_formats():
    now = datetime(2026, 9, 17, 10, 0, tzinfo=UTC)
    assert parse_retry_after("5") == 5.0
    assert parse_retry_after(format_datetime(now + timedelta(seconds=30), usegmt=True), now=now) == pytest.approx(30)
    assert parse_retry_after("garbage") is None
    assert parse_retry_after(None) is None
    assert parse_retry_after("-3") == 0.0


def test_client_uses_settings_defaults(settings):
    client = PoliteClient(transport=httpx.MockTransport(ok_handler))
    try:
        assert client.max_retries == settings.http_max_retries
        assert client.min_interval_s == settings.http_min_interval_s
    finally:
        client.close()
