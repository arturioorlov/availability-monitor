"""Shared API dependencies: settings, DB session, clock, time-range and key-filter parsing.

``create_app(settings, session_factory)`` stores both on ``app.state``; ``None`` means "resolve per
request" from ``get_settings()`` / ``get_session_factory()`` so the module-level ``app`` never
captures an engine at import time.

Time query parameters (``from``/``to``) accept an ISO 8601 date or datetime. A value without an
offset is Europe/Oslo (APP_TZ) local time, like every timestamp the API returns. A date-only ``to``
covers that whole day. Both bounds are inclusive. A ``+`` in the offset that arrived as a space
(unencoded query string) is repaired.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Sequence
from datetime import date, datetime, time, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from storagemon.config import Settings, get_settings
from storagemon.db.models import District, Facility
from storagemon.db.session import SessionFactory, get_session_factory
from storagemon.timeutil import app_tz, ensure_utc_naive, now_utc

_SPACE_OFFSET = re.compile(r"^(.*\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?) (\d{2}(?::?\d{2})?)$")


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings or get_settings()


def get_app_session_factory(request: Request) -> SessionFactory:
    return request.app.state.session_factory or get_session_factory()


def get_db(factory: Annotated[SessionFactory, Depends(get_app_session_factory)]) -> Iterator[Session]:
    with factory() as session:
        yield session


def get_now() -> datetime:
    """Current naive-UTC time; tests override this dependency to freeze the clock."""
    return now_utc()


AppSettings = Annotated[Settings, Depends(get_app_settings)]
AppSessionFactory = Annotated[SessionFactory, Depends(get_app_session_factory)]
DbSession = Annotated[Session, Depends(get_db)]
Now = Annotated[datetime, Depends(get_now)]

FromParam = Annotated[str | None, Query(alias="from", description="ISO date/datetime; no offset = Europe/Oslo")]
ToParam = Annotated[str | None, Query(description="ISO date/datetime (inclusive; a date covers the whole day)")]
KeysParam = Annotated[list[str] | None, Query()]


def parse_time_bound(value: str | None, *, name: str, end: bool = False) -> datetime | None:
    """Query value -> naive UTC bound (see module docstring), 422 on bad input."""
    if value is None or not value.strip():
        return None
    text = value.strip()
    tz = app_tz()
    try:
        if len(text) == 10:
            day = date.fromisoformat(text)
            if end:
                local = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz) - timedelta(microseconds=1)
            else:
                local = datetime.combine(day, time.min, tzinfo=tz)
            return ensure_utc_naive(local)
        match = _SPACE_OFFSET.match(text)
        if match:
            text = f"{match.group(1)}+{match.group(2)}"
        parsed = datetime.fromisoformat(text)
    except ValueError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"invalid '{name}': expected an ISO 8601 date or datetime, got {value!r}",
        ) from None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=tz)
    return ensure_utc_naive(parsed)


def time_range(from_: str | None, to: str | None) -> tuple[datetime | None, datetime | None]:
    return parse_time_bound(from_, name="from"), parse_time_bound(to, name="to", end=True)


def facility_ids_for_keys(session: Session, keys: Sequence[str] | None) -> list[int] | None:
    """Facility ids for filter keys (``None`` = no filter); 404 naming the first unknown key."""
    if not keys:
        return None
    wanted = list(dict.fromkeys(keys))
    found = dict(session.execute(select(Facility.key, Facility.id).where(Facility.key.in_(wanted))).tuples().all())
    for key in wanted:
        if key not in found:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown facility {key!r}")
    return [found[key] for key in wanted]


def check_district_keys(session: Session, keys: Sequence[str] | None) -> list[str] | None:
    if not keys:
        return None
    wanted = list(dict.fromkeys(keys))
    found = set(session.scalars(select(District.key).where(District.key.in_(wanted))))
    for key in wanted:
        if key not in found:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown district {key!r}")
    return wanted
