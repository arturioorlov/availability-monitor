"""Browser session endpoints (dashboard spec §5.1); public routes, see ``storagemon.api.auth``.

- ``POST /api/auth/login`` ``{username, password}`` -> 200 ``{username, auth_enabled}`` and the
  ``storagemon_session`` cookie (HttpOnly, SameSite=Lax, Path=/, ``SESSION_MAX_AGE_DAYS``, and
  Secure whenever auth is configured -- see ``cookie_secure`` in ``storagemon.api.auth``);
  401 ``{"detail": ...}`` on bad credentials (never a Basic challenge); 429 with ``Retry-After`` while
  the client IP is locked out.
- ``POST /api/auth/logout`` -> 200 ``{ok: true}``, clears the cookie (no auth needed).
- ``GET /api/auth/me`` -> 200 ``{username, auth_enabled}`` for a valid cookie or Basic header, else 401.
  A session older than half its lifetime is re-issued (sliding expiry).

With auth disabled (no ``API_BASIC_*``) login and me return ``{username: null, auth_enabled: false}``.
All responses carry ``Cache-Control: no-store``.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response, status

from storagemon.api.auth import (
    SESSION_COOKIE,
    auth_enabled,
    authenticate,
    check_credentials_throttled,
    clear_session_cookie,
    issue_session_token,
    session_max_age_s,
    set_session_cookie,
    verify_session_token,
    to_epoch,
)
from storagemon.api.deps import AppSettings, Now
from storagemon.api.schemas import AuthUserOut, LoginIn, LogoutOut

router = APIRouter(prefix="/auth", tags=["auth"])

NO_STORE = "no-store"


@router.post(
    "/login",
    response_model=AuthUserOut,
    responses={401: {"description": "invalid username or password"}, 429: {"description": "locked out"}},
)
def login(body: LoginIn, request: Request, response: Response, settings: AppSettings, now: Now) -> AuthUserOut:
    response.headers["Cache-Control"] = NO_STORE
    if not auth_enabled(settings):
        return AuthUserOut(username=None, auth_enabled=False)
    if not check_credentials_throttled(request, settings, body.username, body.password, now):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "invalid username or password", headers={"Cache-Control": NO_STORE}
        )
    set_session_cookie(response, request, issue_session_token(settings, settings.api_basic_user, now), settings)
    return AuthUserOut(username=settings.api_basic_user, auth_enabled=True)


@router.post("/logout", response_model=LogoutOut)
def logout(request: Request, response: Response, settings: AppSettings) -> LogoutOut:
    response.headers["Cache-Control"] = NO_STORE
    clear_session_cookie(response, request, settings)
    return LogoutOut(ok=True)


@router.get("/me", response_model=AuthUserOut, responses={401: {"description": "not logged in"}})
def me(request: Request, response: Response, settings: AppSettings, now: Now) -> AuthUserOut:
    response.headers["Cache-Control"] = NO_STORE
    if not auth_enabled(settings):
        return AuthUserOut(username=None, auth_enabled=False)
    session = verify_session_token(settings, request.cookies.get(SESSION_COOKIE), now)
    if session is None:
        return AuthUserOut(username=authenticate(request, settings, now), auth_enabled=True)
    if session.expires_at - to_epoch(now) < session_max_age_s(settings) // 2:
        set_session_cookie(response, request, issue_session_token(settings, session.username, now), settings)
    return AuthUserOut(username=session.username, auth_enabled=True)
