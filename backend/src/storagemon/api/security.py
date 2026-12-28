"""Security headers for every HTTP response (dashboard spec §5.4); pure ASGI middleware.

Headers a route already set are left alone. The CSP allows only the app's own origin plus what the
dashboard needs:
- MapLibre GL: its worker is created from a ``blob:`` URL (``worker-src``/``child-src blob:``) and it
  fetches the CARTO basemap style, vector tiles, glyphs and sprites (``connect-src``/``img-src``
  ``basemaps.cartocdn.com``, ``*.basemaps.cartocdn.com``, ``tiles.basemaps.cartocdn.com``);
- images from ``data:``/``blob:``; fonts are self-hosted (@fontsource), ``data:`` allowed for inlined ones;
- ``style-src 'unsafe-inline'`` for the inline styles MapLibre / Radix / motion put on elements.
Scripts are ``'self'`` only: the SPA must not use inline ``<script>`` blocks (the pre-paint theme
bootstrap is therefore a file, emitted as a hashed ``/assets/theme-init-<hash>.js``). ``/api/docs``
(Swagger UI from cdn.jsdelivr.net with an inline init script) gets its own relaxed policy.
"""

from __future__ import annotations

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

CARTO_HOSTS = (
    "https://basemaps.cartocdn.com",
    "https://*.basemaps.cartocdn.com",
    "https://tiles.basemaps.cartocdn.com",
)
DOCS_PATH = "/api/docs"


def build_csp(directives: dict[str, tuple[str, ...]]) -> str:
    return "; ".join(f"{name} {' '.join(values)}".strip() for name, values in directives.items())


APP_CSP = build_csp(
    {
        "default-src": ("'self'",),
        "script-src": ("'self'",),
        "style-src": ("'self'", "'unsafe-inline'"),
        "img-src": ("'self'", "data:", "blob:", *CARTO_HOSTS),
        "font-src": ("'self'", "data:"),
        "connect-src": ("'self'", *CARTO_HOSTS),
        "worker-src": ("'self'", "blob:"),
        "child-src": ("'self'", "blob:"),
        "manifest-src": ("'self'",),
        "object-src": ("'none'",),
        "base-uri": ("'self'",),
        "form-action": ("'self'",),
        "frame-ancestors": ("'none'",),
    }
)

DOCS_CSP = build_csp(
    {
        "default-src": ("'self'",),
        "script-src": ("'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"),
        "style-src": ("'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"),
        "img-src": ("'self'", "data:", "https://fastapi.tiangolo.com"),
        "connect-src": ("'self'",),
        "object-src": ("'none'",),
        "base-uri": ("'self'",),
        "frame-ancestors": ("'none'",),
    }
)

BASE_HEADERS: tuple[tuple[str, str], ...] = (
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
    ("X-Frame-Options", "DENY"),
    ("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"),
)


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        csp = DOCS_CSP if scope.get("path") == DOCS_PATH else APP_CSP

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in (*BASE_HEADERS, ("Content-Security-Policy", csp)):
                    if name not in headers:
                        headers[name] = value
            await send(message)

        await self.app(scope, receive, send_with_headers)
