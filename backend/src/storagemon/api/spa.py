"""Serve the built dashboard SPA (``frontend/dist``) from ``WEB_DIST_DIR`` (dashboard spec §5.3).

A catch-all GET/HEAD route registered after every API route. It never matches ``/api`` or
``/api/...`` (unknown API paths keep FastAPI's JSON 404/405):
- ``/assets/<file>`` (Vite's content-hashed bundles): ``Cache-Control: public, max-age=31536000,
  immutable``; a missing asset is a 404, never ``index.html``;
- any other existing file in the dist dir (favicon, robots.txt, ...): ``Cache-Control: no-cache``;
- everything else falls back to ``index.html`` (``no-cache``) so client-side routes such as
  ``/facilities/demo-depot`` load the app; a missing path whose last segment has a file
  extension is a 404 unless the client accepts ``text/html``;
- dist dir without ``index.html``: a small placeholder page (200, ``no-cache``).
Files are sent with an ETag; ``If-None-Match`` gives 304. Dot-files, ``..``, backslashes, ``:`` and
symlinks escaping the dist dir are refused. The dist dir is read from settings per request.
"""

from __future__ import annotations

import mimetypes
import os
from pathlib import Path

from fastapi import FastAPI
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from starlette.routing import Match, Route
from starlette.types import Scope

from storagemon.config import get_settings

API_PREFIX = "/api"
ASSETS_DIR = "assets"
IMMUTABLE = "public, max-age=31536000, immutable"
NO_CACHE = "no-cache"

# Explicit web types: on Windows ``mimetypes`` reads the registry, which may map .js to text/plain
# (refused by browsers under X-Content-Type-Options: nosniff).
MEDIA_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".map": "application/json",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
}

PLACEHOLDER_HTML = """<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Склад·монитор</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         font: 16px/1.5 system-ui, sans-serif; background: #111418; color: #e6e8eb; }
  main { max-width: 32rem; padding: 2rem; }
  code { background: rgba(127,127,127,.2); padding: .1rem .35rem; border-radius: 4px; }
</style>
</head>
<body>
<main>
  <h1>Склад·монитор</h1>
  <p>Интерфейс ещё не собран: в каталоге <code>WEB_DIST_DIR</code> нет <code>index.html</code>.</p>
  <p>API работает: <code>/api/health</code>.</p>
</main>
</body>
</html>
"""


def _route_path(scope: Scope) -> str:
    path = scope.get("path", "")
    root = scope.get("root_path", "")
    return path[len(root):] if root and path.startswith(root) else path


def is_api_path(path: str) -> bool:
    return path == API_PREFIX or path.startswith(API_PREFIX + "/")


class SpaRoute(Route):
    """Catch-all route that refuses to match API paths."""

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        if scope["type"] == "http" and is_api_path(_route_path(scope)):
            return Match.NONE, {}
        return super().matches(scope)


def safe_file(dist_dir: Path, rel_path: str) -> Path | None:
    """The regular file ``rel_path`` inside ``dist_dir``, or None (missing, hidden or escaping)."""
    if "\x00" in rel_path or "\\" in rel_path:
        return None
    parts = [part for part in rel_path.split("/") if part not in ("", ".")]
    if not parts or any(part == ".." or part.startswith(".") or ":" in part for part in parts):
        return None
    try:
        base = dist_dir.resolve()
        candidate = base.joinpath(*parts).resolve()
    except (OSError, RuntimeError, ValueError):
        return None
    if not candidate.is_relative_to(base) or not candidate.is_file():
        return None
    return candidate


def _media_type(path: Path) -> str:
    return MEDIA_TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"


def file_response(request: Request, path: Path, cache_control: str) -> Response:
    stat_result = os.stat(path)
    response = FileResponse(
        path, stat_result=stat_result, media_type=_media_type(path), headers={"Cache-Control": cache_control}
    )
    etag = response.headers.get("etag")
    if_none_match = request.headers.get("if-none-match")
    if etag and if_none_match:
        tags = [tag.strip().removeprefix("W/") for tag in if_none_match.split(",")]
        if etag in tags or "*" in tags:
            return Response(status_code=304, headers={"ETag": etag, "Cache-Control": cache_control})
    return response


def spa_response(request: Request, dist_dir: Path) -> Response:
    rel_path = request.path_params.get("path", "")
    not_found = PlainTextResponse("Not Found", status_code=404, headers={"Cache-Control": NO_CACHE})
    if rel_path == ASSETS_DIR or rel_path.startswith(ASSETS_DIR + "/"):
        asset = safe_file(dist_dir, rel_path)
        return file_response(request, asset, IMMUTABLE) if asset is not None else not_found
    if rel_path:
        existing = safe_file(dist_dir, rel_path)
        if existing is not None:
            return file_response(request, existing, NO_CACHE)
        last_segment = rel_path.rstrip("/").rsplit("/", 1)[-1]
        if "." in last_segment and "text/html" not in request.headers.get("accept", ""):
            return not_found
    index = dist_dir / "index.html"
    if not index.is_file():
        return HTMLResponse(PLACEHOLDER_HTML, headers={"Cache-Control": NO_CACHE})
    return file_response(request, index, NO_CACHE)


def register_spa(app: FastAPI) -> None:
    """Add the catch-all SPA route; call after every other route has been registered."""

    def spa(request: Request) -> Response:
        settings = request.app.state.settings or get_settings()
        return spa_response(request, Path(settings.web_dist_dir))

    app.router.routes.append(SpaRoute("/{path:path}", spa, methods=["GET", "HEAD"], include_in_schema=False))
