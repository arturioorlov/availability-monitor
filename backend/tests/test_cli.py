import sys
import types

import pytest
from sqlalchemy import func, select
from typer.testing import CliRunner

from storagemon.cli import app
from storagemon.db.models import Base, Facility
from storagemon.db.session import get_engine, get_session_factory

runner = CliRunner()


@pytest.fixture
def env_db():
    """Tables in the DATABASE_URL database configured by the autouse env fixture."""
    Base.metadata.create_all(get_engine())
    return get_session_factory()


def test_seed_command(env_db):
    result = runner.invoke(app, ["seed"])
    assert result.exit_code == 0, result.output
    assert "created=" in result.output
    with env_db() as s:
        assert s.scalar(select(func.count()).select_from(Facility)) == 1


def test_run_source_unknown_source(env_db):
    result = runner.invoke(app, ["run-source", "nope"])
    assert result.exit_code == 2
    assert "unknown source" in result.output


def test_run_source_dry_run_unknown_source():
    result = runner.invoke(app, ["run-source", "nope", "--dry-run"])
    assert result.exit_code == 2
    assert "not found in registry" in result.output


def test_test_alert_log_only():
    result = runner.invoke(app, ["test-alert"])
    assert result.exit_code == 0
    assert "log only" in result.output and "sent" in result.output


def test_api_command_runs_uvicorn(monkeypatch):
    calls = []
    import uvicorn

    monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: calls.append((a, kw)))
    result = runner.invoke(app, ["api"])
    assert result.exit_code == 0, result.output
    assert calls == [(("storagemon.api.app:app",), {"host": "127.0.0.1", "port": 7410, "reload": False})]


def test_scheduler_commands_import_lazily(monkeypatch):
    calls = []
    fake = types.ModuleType("storagemon.scheduler")
    fake.run_forever = lambda sf: calls.append(("forever", sf))
    fake.run_due_once = lambda sf: calls.append(("due", sf)) or "2 sources run"
    fake.check_stale_once = lambda sf: calls.append(("stale", sf))
    import storagemon

    monkeypatch.setattr(storagemon, "scheduler", fake, raising=False)
    monkeypatch.setitem(sys.modules, "storagemon.scheduler", fake)
    assert runner.invoke(app, ["scheduler"]).exit_code == 0
    due = runner.invoke(app, ["run-due"])
    assert due.exit_code == 0 and "2 sources run" in due.output
    assert runner.invoke(app, ["check-stale"]).exit_code == 0
    assert [name for name, _ in calls] == ["forever", "due", "stale"]
    assert all(sf is get_session_factory() for _, sf in calls)


def test_check_stale_falls_back_without_scheduler_function(monkeypatch, env_db):
    import storagemon

    fake = types.ModuleType("storagemon.scheduler")
    monkeypatch.setattr(storagemon, "scheduler", fake, raising=False)
    monkeypatch.setitem(sys.modules, "storagemon.scheduler", fake)
    result = runner.invoke(app, ["check-stale"])
    assert result.exit_code == 0, result.output
    assert "no stale sources" in result.output


def test_cli_logging_keeps_secret_request_urls_out_of_logs(caplog, monkeypatch):
    """TOKEN-IN-LOGS: httpx logs every request URL at INFO; the Telegram URL contains the bot token."""
    import logging

    import httpx

    from storagemon.alerts import TelegramNotifier, ping_healthcheck

    for name in ("httpx", "httpcore"):
        monkeypatch.setattr(logging.getLogger(name), "level", logging.NOTSET)  # restored after the test
    assert runner.invoke(app, ["test-alert"]).exit_code == 0  # the callback configures logging
    caplog.set_level(logging.DEBUG)
    ok = httpx.MockTransport(lambda request: httpx.Response(200, json={"ok": True}))
    assert TelegramNotifier("DUMMY-BOT-TOKEN", "1", transport=ok, sleep=lambda s: None).send("x") is True
    assert ping_healthcheck("https://health.example.test/ping/DUMMY-PING-ID", transport=ok) is True
    assert "DUMMY-" not in caplog.text


def test_run_source_does_not_run_in_parallel_with_the_scheduler(env_db):
    """F8 / CLI-RUNSOURCE-NO-LOCK: `run-source` must respect the scheduler lock (spec §9: never in parallel)."""
    import importlib

    from storagemon.db.models import AppKV, District, Operator, ScrapeRun, Source
    from storagemon.db.session import session_scope
    from storagemon.timeutil import now_utc

    with session_scope(env_db) as s:
        s.add_all([District(key="d1", name_ru="D"), Operator(key="op1", name="Op")])
        s.add(Source(key="fake-src", adapter="fake", enabled=True, base_interval_min=60, peak_interval_min=60, params={}))
    lock = importlib.import_module("storagemon.scheduler").SchedulerLock(env_db, "scheduler-host:7:live")
    assert lock.acquire(now_utc())

    refused = runner.invoke(app, ["run-source", "fake-src"])
    assert refused.exit_code == 3, refused.output
    assert "scheduler lock held by" in refused.output and "scheduler-host:7:live" in refused.output
    with env_db() as s:
        assert s.scalar(select(func.count()).select_from(ScrapeRun)) == 0

    assert lock.release()
    result = runner.invoke(app, ["run-source", "fake-src"])
    assert result.exit_code == 0, result.output
    assert "status=ok" in result.output
    with env_db() as s:
        assert s.scalar(select(func.count()).select_from(ScrapeRun)) == 1
        assert s.get(AppKV, "scheduler_lock") is None  # released after the run
