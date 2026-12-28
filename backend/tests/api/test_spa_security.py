"""SPA serving from WEB_DIST_DIR (dashboard spec §5.3) and security headers (§5.4)."""

import pytest

from storagemon.api.security import APP_CSP, CARTO_HOSTS, DOCS_CSP
from storagemon.api.spa import safe_file
from storagemon.config import Settings, get_settings

INDEX = "<!doctype html><html><body><div id=root></div><script type=module src=/assets/app-3f2a.js></script></body></html>"


@pytest.fixture
def dist(tmp_path):
    root = tmp_path / "web"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text(INDEX, encoding="utf-8")
    (root / "assets" / "app-3f2a.js").write_text("console.log('app')", encoding="utf-8")
    (root / "assets" / "app-3f2a.css").write_text("body{}", encoding="utf-8")
    (root / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", encoding="utf-8")
    (root / ".env").write_text("SECRET=1", encoding="utf-8")
    (tmp_path / "outside.txt").write_text("outside", encoding="utf-8")
    return root


@pytest.fixture
def site(api_data, make_api, dist):
    return make_api(api_data.session_factory, settings=Settings(web_dist_dir=str(dist)))


def test_index_and_client_side_routes_fall_back_to_index(site):
    for path in ("/", "/facilities", "/facilities/fixture-facility", "/events?type=price_changed", "/login"):
        resp = site.get(path)
        assert resp.status_code == 200, path
        assert resp.text == INDEX
        assert resp.headers["content-type"] == "text/html; charset=utf-8"
        assert resp.headers["cache-control"] == "no-cache"


def test_assets_are_immutable_and_never_fall_back(site):
    resp = site.get("/assets/app-3f2a.js")
    assert resp.status_code == 200 and resp.text == "console.log('app')"
    assert resp.headers["content-type"] == "text/javascript; charset=utf-8"
    assert resp.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert site.get("/assets/app-3f2a.css").headers["content-type"] == "text/css; charset=utf-8"
    for path in ("/assets/app-old.js", "/assets", "/assets/", "/assets/nested/missing.css"):
        missing = site.get(path, headers={"Accept": "text/html"})
        assert missing.status_code == 404, path


def test_other_static_files_and_missing_files(site):
    icon = site.get("/favicon.svg")
    assert icon.status_code == 200 and icon.headers["content-type"] == "image/svg+xml"
    assert icon.headers["cache-control"] == "no-cache"
    assert site.get("/robots.txt").status_code == 404
    assert site.get("/robots.txt", headers={"Accept": "text/html,*/*"}).text == INDEX


def test_etag_revalidation(site):
    first = site.get("/assets/app-3f2a.js")
    etag = first.headers["etag"]
    again = site.get("/assets/app-3f2a.js", headers={"If-None-Match": etag})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["cache-control"] == "public, max-age=31536000, immutable"
    index_etag = site.get("/").headers["etag"]
    assert site.get("/facilities", headers={"If-None-Match": f'W/{index_etag}'}).status_code == 304


def test_head_requests(site):
    resp = site.head("/assets/app-3f2a.js")
    assert resp.status_code == 200 and resp.content == b""
    assert site.head("/facilities").status_code == 200


def test_hidden_and_escaping_paths_are_not_served(site, dist):
    for path in ("/.env", "/%2e%2e/outside.txt", "/assets/..%2f..%2foutside.txt", "/..%5coutside.txt"):
        resp = site.get(path, headers={"Accept": "text/html"})
        assert "SECRET" not in resp.text and "outside" not in resp.text, path
    assert safe_file(dist, "../outside.txt") is None
    assert safe_file(dist, "assets/../../outside.txt") is None
    assert safe_file(dist, ".env") is None
    assert safe_file(dist, "C:/Windows/win.ini") is None
    assert safe_file(dist, "assets\\app-3f2a.js") is None
    assert safe_file(dist, "assets/app-3f2a.js") == (dist / "assets" / "app-3f2a.js").resolve()


def test_api_paths_are_never_shadowed(site):
    for method, path in (("get", "/api"), ("get", "/api/"), ("get", "/api/nope"), ("post", "/api/nope"),
                         ("get", "/api/facilities/nope/x/y")):
        resp = getattr(site, method)(path, headers={"Accept": "text/html"})
        assert resp.status_code == 404, path
        assert resp.json() == {"detail": "Not Found"}
    assert site.get("/api/health").json()["db_ok"] is True
    assert site.get("/apiary").text == INDEX  # only the /api prefix segment is reserved


def test_spa_shell_is_public_when_auth_enabled(api_data, make_api, dist):
    settings = Settings(web_dist_dir=str(dist), api_basic_user="u", api_basic_password="p")
    client = make_api(api_data.session_factory, settings=settings)
    assert client.get("/facilities").status_code == 200
    assert client.get("/assets/app-3f2a.js").status_code == 200
    assert client.get("/api/overview").status_code == 401


def test_placeholder_when_dist_is_missing(api_data, make_api, tmp_path):
    client = make_api(api_data.session_factory, settings=Settings(web_dist_dir=str(tmp_path / "nope")))
    resp = client.get("/overview")
    assert resp.status_code == 200 and "Склад·монитор" in resp.text and "WEB_DIST_DIR" in resp.text
    assert resp.headers["cache-control"] == "no-cache"
    assert client.get("/assets/app.js").status_code == 404
    assert client.post("/overview").status_code == 405


def test_web_dist_dir_setting(monkeypatch, tmp_path):
    monkeypatch.delenv("WEB_DIST_DIR", raising=False)
    assert Settings(_env_file=None).web_dist_dir == "/app/web"
    monkeypatch.setenv("WEB_DIST_DIR", str(tmp_path))
    get_settings.cache_clear()
    assert get_settings().web_dist_dir == str(tmp_path)


# --- compression ---------------------------------------------------------------------------------
def test_json_over_1kib_is_gzipped(api):
    """The dashboard refetches every 5 min: JSON must not go out raw (nothing else compresses it)."""
    resp = api.get("/api/events", params={"limit": 50}, headers={"Accept-Encoding": "gzip"})
    assert resp.status_code == 200 and resp.json()["items"]
    assert resp.headers["content-encoding"] == "gzip"
    assert "accept-encoding" in resp.headers["vary"].lower()
    assert int(resp.headers["content-length"]) < len(resp.content)


def test_small_and_identity_responses_are_left_alone(api):
    small = api.get("/api/auth/me", headers={"Accept-Encoding": "gzip"})
    assert small.status_code == 200 and "content-encoding" not in small.headers  # under minimum_size
    plain = api.get("/api/events", params={"limit": 50}, headers={"Accept-Encoding": "identity"})
    assert plain.status_code == 200 and "content-encoding" not in plain.headers


def test_spa_bundles_are_gzipped_but_images_are_not(site, dist):
    (dist / "assets" / "big-3f2a.js").write_text("console.log('hello'); " * 500, encoding="utf-8")
    (dist / "assets" / "logo-3f2a.png").write_bytes(bytes.fromhex("89504e470d0a1a0a") + bytes(4096))
    js = site.get("/assets/big-3f2a.js", headers={"Accept-Encoding": "gzip"})
    assert js.status_code == 200 and js.headers["content-encoding"] == "gzip"
    assert js.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert js.text.count("console.log") == 500
    again = site.get("/assets/big-3f2a.js", headers={"If-None-Match": js.headers["etag"], "Accept-Encoding": "gzip"})
    assert again.status_code == 304 and again.content == b""  # revalidation still works through gzip
    png = site.get("/assets/logo-3f2a.png", headers={"Accept-Encoding": "gzip"})
    assert png.status_code == 200 and "content-encoding" not in png.headers  # already-compressed type


# --- security headers ----------------------------------------------------------------------------
BASE = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "DENY",
}


@pytest.mark.parametrize(
    "method,path,status",
    [("get", "/api/health", 200), ("get", "/", 200), ("get", "/assets/app-3f2a.js", 200),
     ("get", "/api/nope", 404), ("post", "/api/auth/login", 422), ("get", "/api/export/observations.csv", 200)],
)
def test_security_headers_on_every_response(site, method, path, status):
    resp = getattr(site, method)(path)
    assert resp.status_code == status
    for name, value in BASE.items():
        assert resp.headers[name] == value
    assert resp.headers["permissions-policy"].startswith("camera=()")
    assert resp.headers["content-security-policy"] == APP_CSP


def test_security_headers_on_401(api_data, make_api):
    client = make_api(api_data.session_factory, settings=Settings(api_basic_user="u", api_basic_password="p"))
    resp = client.get("/api/overview")
    assert resp.status_code == 401 and resp.headers["x-frame-options"] == "DENY"


def test_csp_allows_maplibre_and_carto_only():
    directives = dict(part.split(" ", 1) for part in APP_CSP.split("; "))
    assert directives["default-src"] == "'self'"
    assert directives["script-src"] == "'self'"
    assert directives["worker-src"] == "'self' blob:" and directives["child-src"] == "'self' blob:"
    assert directives["frame-ancestors"] == "'none'" and directives["object-src"] == "'none'"
    assert directives["font-src"] == "'self' data:"
    for directive in ("connect-src", "img-src"):
        for host in ("https://basemaps.cartocdn.com", "https://*.basemaps.cartocdn.com",
                     "https://tiles.basemaps.cartocdn.com"):
            assert host in directives[directive].split()
    assert "data:" in directives["img-src"] and "blob:" in directives["img-src"]
    assert set(CARTO_HOSTS) <= set(directives["connect-src"].split())
    assert "unsafe-eval" not in APP_CSP and "fonts.googleapis" not in APP_CSP


def test_swagger_ui_gets_its_own_csp(api):
    resp = api.get("/api/docs")
    assert resp.status_code == 200
    assert resp.headers["content-security-policy"] == DOCS_CSP
    assert "https://cdn.jsdelivr.net" in DOCS_CSP


def test_route_headers_are_not_overwritten(site):
    resp = site.post("/api/auth/login", json={"username": "a", "password": "b"})
    assert resp.headers["cache-control"] == "no-store"
