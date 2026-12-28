"""Shared fixtures.

Isolation: every test gets empty TELEGRAM_*/HEALTHCHECK env, HTTP_MIN_INTERVAL_S=0, a throwaway
DATABASE_URL, and fresh settings/engine caches, so a developer ``.env`` never leaks into tests.

Fixtures:
- ``settings``                 Settings for the test env
- ``engine`` / ``session_factory`` / ``session``   SQLite file DB in tmp_path with all tables
- ``seeded_session_factory``   session_factory after ``seed.sync`` of the bundled example sources.yaml
- ``clock``                    FakeClock (naive-UTC ``now()``, ``monotonic()``, ``sleep()`` that advances)
- ``make_client``              factory -> PoliteClient over httpx.MockTransport(handler), no real sleeping
- ``fake_source``              factory creating district/operator/source/facility rows for a FakeAdapter source
- ``set_source_params``        update Source.params in the DB (e.g. between runner runs)
- ``notifier``                 RecordingNotifier (collects alert texts)
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from storagemon.config import Settings, get_settings
from storagemon.db.models import Base, District, Facility, Operator, Source
from storagemon.db.session import SessionFactory, make_engine, make_session_factory, reset_engine_cache, session_scope
from storagemon.http import SHARED_THROTTLE, PoliteClient

TESTS_DIR = Path(__file__).resolve().parent
BACKEND_DIR = TESTS_DIR.parent

@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[None]:
    monkeypatch.chdir(tmp_path)
    for var in (
        "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "HEALTHCHECK_PING_URL",
        "API_BASIC_USER", "API_BASIC_PASSWORD", "SESSION_SECRET", "SESSION_COOKIE_SECURE",
    ):
        monkeypatch.setenv(var, "")
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'env.db').as_posix()}")
    monkeypatch.setenv("HTTP_MIN_INTERVAL_S", "0")
    monkeypatch.setenv("STORE_RAW", "true")
    monkeypatch.setenv("ABSENCE_CONFIRM_HOURS", "48")
    monkeypatch.setenv("ALERT_COOLDOWN_MIN", "180")
    monkeypatch.setenv("APP_TZ", "Europe/Oslo")
    get_settings.cache_clear()
    reset_engine_cache()
    SHARED_THROTTLE.reset()
    yield
    get_settings.cache_clear()
    reset_engine_cache()
    SHARED_THROTTLE.reset()


@pytest.fixture
def settings() -> Settings:
    return get_settings()


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    eng = make_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}")
    Base.metadata.create_all(eng)
    yield eng
    eng.dispose()


@pytest.fixture
def session_factory(engine: Engine) -> SessionFactory:
    return make_session_factory(engine)


@pytest.fixture
def session(session_factory: SessionFactory) -> Iterator[Session]:
    with session_factory() as s:
        yield s


@pytest.fixture
def seeded_session_factory(session_factory: SessionFactory) -> SessionFactory:
    from storagemon.seed import sync

    sync(session_factory)
    return session_factory


class FakeClock:
    """Deterministic clock: ``now()`` naive UTC, ``monotonic()`` seconds, ``sleep()`` advances both."""

    def __init__(self, start: datetime = datetime(2026, 9, 17, 10, 0, 0)) -> None:
        self.current = start
        self._mono = 1000.0
        self.sleeps: list[float] = []

    def now(self) -> datetime:
        return self.current

    def monotonic(self) -> float:
        return self._mono

    def advance(self, **delta: float) -> datetime:
        step = timedelta(**delta)
        self.current += step
        self._mono += step.total_seconds()
        return self.current

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.advance(seconds=seconds)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def make_client(clock: FakeClock) -> Iterator[Callable[..., PoliteClient]]:
    clients: list[PoliteClient] = []

    def factory(handler: Callable[[httpx.Request], httpx.Response], **kwargs: Any) -> PoliteClient:
        kwargs.setdefault("min_interval_s", 0.0)
        kwargs.setdefault("sleep", clock.sleep)
        kwargs.setdefault("clock", clock.monotonic)
        kwargs.setdefault("jitter", lambda: 0.0)
        client = PoliteClient(transport=httpx.MockTransport(handler), **kwargs)
        clients.append(client)
        return client

    yield factory
    for client in clients:
        client.close()


@pytest.fixture
def fake_source(session_factory: SessionFactory) -> Callable[..., str]:
    """Create rows for a source using the fake adapter.

    facilities: iterable of facility keys or dicts with Facility column overrides (``key`` required).
    """

    def factory(
        source_key: str = "fake-src",
        facilities: tuple[str | dict[str, Any], ...] | list[str | dict[str, Any]] = ("fake-fac",),
        params: dict[str, Any] | None = None,
        adapter: str = "fake",
        enabled: bool = True,
        base_interval_min: int = 60,
        peak_interval_min: int = 30,
        quiet_start_hour: int | None = None,
        quiet_end_hour: int | None = None,
    ) -> str:
        with session_scope(session_factory) as s:
            if s.get(District, "d1") is None:
                s.add(District(key="d1", name_ru="Test", sort_order=1))
            operator = s.scalar(select(Operator).where(Operator.key == "op1"))
            if operator is None:
                operator = Operator(key="op1", name="Test operator")
                s.add(operator)
            s.add(
                Source(
                    key=source_key,
                    adapter=adapter,
                    enabled=enabled,
                    base_interval_min=base_interval_min,
                    peak_interval_min=peak_interval_min,
                    quiet_start_hour=quiet_start_hour,
                    quiet_end_hour=quiet_end_hour,
                    params=params or {},
                )
            )
            s.flush()
            for fac in facilities:
                values = {"key": fac} if isinstance(fac, str) else dict(fac)
                values.setdefault("name", values["key"])
                values.setdefault("district_key", "d1")
                values.setdefault("active", True)
                s.add(Facility(operator_id=operator.id, source_key=source_key, **values))
        return source_key

    return factory


@pytest.fixture
def set_source_params(session_factory: SessionFactory) -> Callable[[str, dict[str, Any]], None]:
    def setter(source_key: str, params: dict[str, Any]) -> None:
        with session_scope(session_factory) as s:
            source = s.get(Source, source_key)
            assert source is not None
            source.params = params

    return setter


class RecordingNotifier:
    def __init__(self, result: bool = True) -> None:
        self.messages: list[str] = []
        self.result = result

    def send(self, text: str) -> bool:
        self.messages.append(text)
        return self.result


@pytest.fixture
def notifier() -> RecordingNotifier:
    return RecordingNotifier()
