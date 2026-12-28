"""``storagemon`` command line (spec §12).

``scheduler``/``run-due``/``check-stale`` import ``storagemon.scheduler`` lazily; the scheduler
module is expected to provide ``run_forever(session_factory)``, ``run_due_once(session_factory)``
and optionally ``check_stale_once(session_factory)`` (check-stale falls back to
``storagemon.checks.check_stale`` when it is absent).
"""

from __future__ import annotations

import json
import logging
import sys

import typer

from storagemon.config import get_settings

app = typer.Typer(no_args_is_help=True, add_completion=False, help="self-storage monitoring backend.")


@app.callback()
def _main() -> None:
    logging.basicConfig(
        level=getattr(logging, get_settings().log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    # httpx/httpcore log full request URLs at INFO/DEBUG; the Telegram URL embeds the bot token and
    # HEALTHCHECK_PING_URL is a secret. PoliteClient logs its own retries.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
        except (AttributeError, ValueError, OSError):
            pass


def _session_factory():  # noqa: ANN202 - avoid importing SQLAlchemy at CLI import time
    from storagemon.db.session import get_session_factory

    return get_session_factory()


@app.command()
def seed() -> None:
    """Sync sources.yaml into the database."""
    from storagemon.seed import sync

    report = sync(_session_factory())
    typer.echo(report.summary())


@app.command("run-source")
def run_source_cmd(
    key: str = typer.Argument(..., help="Source key from sources.yaml"),
    dry_run: bool = typer.Option(False, "--dry-run", help="Collect and print normalized JSON; no DB access."),
    print_result: bool = typer.Option(False, "--print", help="Also print the normalized SourceResult JSON."),
) -> None:
    """Run one source now (trigger=cli). Refused (exit 3) while a live scheduler holds the lock."""
    from storagemon.runner import RunOutcome, run_source, source_result_to_json

    try:
        if dry_run:
            data = run_source(None, key, trigger="cli", dry_run=True)
            typer.echo(json.dumps(data, indent=2, ensure_ascii=False))
            return
        from storagemon.scheduler import run_source_once

        locked = run_source_once(_session_factory(), key, trigger="cli")
    except (KeyError, ValueError) as exc:  # unknown source/adapter; adapter errors in dry-run
        typer.echo(f"error: {exc}", err=True)
        raise typer.Exit(code=2) from None
    except Exception as exc:  # noqa: BLE001 - dry-run surfaces adapter exceptions
        typer.echo(f"error: {type(exc).__name__}: {exc}", err=True)
        raise typer.Exit(code=1) from None
    if locked.lock_holder is not None:
        typer.echo(
            f"error: scheduler lock held by {locked.lock_holder}; not running {key} in parallel with the scheduler. "
            f"Queue it instead: POST /api/sources/{key}/run (runs on the next scheduler tick).",
            err=True,
        )
        raise typer.Exit(code=3)
    outcome = locked.outcome
    assert isinstance(outcome, RunOutcome)
    if print_result and outcome.result is not None:
        typer.echo(source_result_to_json(outcome.result))
    typer.echo(
        f"run {outcome.run_id} {outcome.source_key}: status={outcome.status} listings={outcome.listings_count} "
        f"events={outcome.events_count} requests={outcome.requests_count}"
    )
    for warning in outcome.warnings:
        typer.echo(f"warning: {warning}")
    if outcome.error_text:
        typer.echo(f"error: {outcome.error_text}", err=True)
    if outcome.status in ("failed", "blocked"):
        raise typer.Exit(code=1)


@app.command("run-due")
def run_due() -> None:
    """Run every source that is due now (one scheduler tick without the loop)."""
    from storagemon.scheduler import run_due_once

    result = run_due_once(_session_factory())
    if result is not None:
        typer.echo(result)


@app.command()
def scheduler() -> None:
    """Run the scheduler loop forever."""
    from storagemon.scheduler import run_forever

    run_forever(_session_factory())


@app.command()
def api(
    host: str = typer.Option("127.0.0.1", help="Bind address"),
    port: int = typer.Option(7410, help="Port"),
    reload: bool = typer.Option(False, help="Auto-reload (dev)"),
) -> None:
    """Run the REST API with uvicorn (dev server)."""
    import uvicorn

    uvicorn.run("storagemon.api.app:app", host=host, port=port, reload=reload)


@app.command("check-stale")
def check_stale_cmd() -> None:
    """Evaluate staleness of all enabled sources and fire/resolve stale alerts."""
    import importlib

    try:
        # import_module reads sys.modules; `import storagemon.scheduler as m` would prefer a stale
        # package attribute over it.
        scheduler_mod = importlib.import_module("storagemon.scheduler")
    except ModuleNotFoundError:
        scheduler_mod = None
    check_once = getattr(scheduler_mod, "check_stale_once", None)
    if check_once is not None:
        result = check_once(_session_factory())
        if result is not None:
            typer.echo(result)
        return
    from storagemon.checks import check_stale

    stale = check_stale(_session_factory())
    if not stale:
        typer.echo("no stale sources")
    for item in stale:
        typer.echo(f"stale: {item.source_key} last_ok={item.last_ok_at} age={item.age} threshold={item.threshold}")


@app.command("test-alert")
def test_alert(message: str = typer.Option("storagemon test alert", help="Text to send")) -> None:
    """Send a test message through the configured notifier (Telegram, or log only)."""
    from storagemon.alerts import TelegramNotifier, format_message, make_notifier

    notifier = make_notifier()
    ok = notifier.send(format_message("test", message))
    channel = "telegram" if isinstance(notifier, TelegramNotifier) else "log only (TELEGRAM_* not set)"
    typer.echo(f"test alert via {channel}: {'sent' if ok else 'FAILED'}")
    if not ok:
        raise typer.Exit(code=1)


if __name__ == "__main__":
    app()
