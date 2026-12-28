"""FastAPI application (spec §11): ``uvicorn storagemon.api.app:app``.

The API lives under ``/api``. ``GET /api/health`` and ``/api/auth/*`` are public; every other API
route, including the OpenAPI schema (``/api/openapi.json``) and Swagger UI (``/api/docs``), requires
HTTP Basic auth or the dashboard session cookie when ``API_BASIC_USER``/``API_BASIC_PASSWORD`` are
set (``storagemon.api.auth``). Every other GET path serves the dashboard SPA from ``WEB_DIST_DIR``
(``storagemon.api.spa``). All responses carry the security headers of ``storagemon.api.security``
and are gzip-compressed above 1 KiB, so the deployment does not depend on the proxy for that.
"""

from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse

from storagemon import __version__
from storagemon.api.auth import LoginLimiter, require_basic_auth
from storagemon.api.routers import analytics, auth, events, export, facilities, health, manual, overview, runs
from storagemon.api.security import SecurityHeadersMiddleware
from storagemon.api.spa import register_spa
from storagemon.config import Settings
from storagemon.db.session import SessionFactory

API_PREFIX = "/api"


def create_app(settings: Settings | None = None, session_factory: SessionFactory | None = None) -> FastAPI:
    """Build the app. ``None`` settings/session factory are resolved per request from the environment."""
    app = FastAPI(
        title="storagemon",
        version=__version__,
        description="self-storage competitor monitoring API. Timestamps are Europe/Oslo ISO 8601.",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    app.state.session_factory = session_factory
    app.state.login_limiter = LoginLimiter()
    # Compress JSON and the SPA bundles: the dashboard refetches ~120 KB of JSON every 5 min and the
    # map chunk alone is 1 MB. Added first, so the security headers wrap it; already-compressed
    # types (.woff2/.png/...) and 206/pre-encoded responses are skipped by the middleware itself.
    # Level 6 rather than starlette's 9: ~1 % larger, several times cheaper on the 1 MB chunk.
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)
    app.add_middleware(SecurityHeadersMiddleware)

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(auth.router, prefix=API_PREFIX)
    protected = [Depends(require_basic_auth)]
    for module in (overview, facilities, events, runs, manual, export, analytics):
        app.include_router(module.router, prefix=API_PREFIX, dependencies=protected)

    @app.get(f"{API_PREFIX}/openapi.json", include_in_schema=False, dependencies=protected)
    def openapi_schema() -> JSONResponse:
        return JSONResponse(app.openapi())

    @app.get(f"{API_PREFIX}/docs", include_in_schema=False, dependencies=protected)
    def swagger_ui() -> HTMLResponse:
        return get_swagger_ui_html(openapi_url=f"{API_PREFIX}/openapi.json", title="storagemon API")

    register_spa(app)  # last: catch-all for non-API GET paths
    return app


app = create_app()
