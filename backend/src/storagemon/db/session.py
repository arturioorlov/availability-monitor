"""Engine / session factories and the DB-backed KV store (``app_kv``)."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from storagemon.config import get_settings
from storagemon.db.models import AppKV
from storagemon.timeutil import now_utc

SessionFactory = sessionmaker[Session]


def _json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def make_engine(url: str | None = None, *, echo: bool = False) -> Engine:
    """Engine for ``url`` (default: settings.database_url).

    SQLite: check_same_thread=False, foreign keys enforced, StaticPool for in-memory URLs.
    MySQL/MariaDB: pool_pre_ping, pool_recycle=3600.
    """
    url = url or get_settings().database_url
    parsed = make_url(url)
    kwargs: dict[str, Any] = {"echo": echo, "json_serializer": _json_dumps}
    if parsed.get_backend_name() == "sqlite":
        kwargs["connect_args"] = {"check_same_thread": False}
        if parsed.database in (None, "", ":memory:"):
            kwargs["poolclass"] = StaticPool
        engine = create_engine(url, **kwargs)
        event.listen(engine, "connect", _sqlite_on_connect)
        return engine
    kwargs.update(pool_pre_ping=True, pool_recycle=3600)
    return create_engine(url, **kwargs)


def _sqlite_on_connect(dbapi_connection: Any, _record: Any) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


def make_session_factory(engine: Engine) -> SessionFactory:
    return sessionmaker(bind=engine, expire_on_commit=False)


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    return make_engine()


@lru_cache(maxsize=1)
def get_session_factory() -> SessionFactory:
    return make_session_factory(get_engine())


def reset_engine_cache() -> None:
    """Dispose the cached engine (tests / after changing DATABASE_URL)."""
    if get_engine.cache_info().currsize:
        get_engine().dispose()
    get_engine.cache_clear()
    get_session_factory.cache_clear()


@contextmanager
def session_scope(session_factory: SessionFactory) -> Iterator[Session]:
    """Session that commits on success and rolls back on error."""
    session = session_factory()
    try:
        yield session
        session.commit()
    except BaseException:
        session.rollback()
        raise
    finally:
        session.close()


class DbKV:
    """KV protocol implementation over ``app_kv``; each call is its own short transaction."""

    def __init__(self, session_factory: SessionFactory) -> None:
        self._session_factory = session_factory

    def get(self, key: str) -> Any | None:
        with self._session_factory() as session:
            row = session.get(AppKV, key)
            return None if row is None else row.value

    def set(self, key: str, value: Any) -> None:
        with session_scope(self._session_factory) as session:
            row = session.get(AppKV, key)
            if row is None:
                session.add(AppKV(key=key, value=value, updated_at=now_utc()))
            else:
                row.value = value
                row.updated_at = now_utc()

    def delete(self, key: str) -> None:
        with session_scope(self._session_factory) as session:
            row = session.get(AppKV, key)
            if row is not None:
                session.delete(row)
