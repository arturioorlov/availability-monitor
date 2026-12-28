"""run_source = collect -> raw payloads -> ingest (+events) -> finish run -> checks -> alerts.

Run status: ``blocked`` (SourceBlocked), ``failed`` (any other error, incl. layout change,
forbidden request, unknown adapter, ingest error), ``anomaly`` (a facility held back by the
anomaly guard), ``partial`` (an active facility of the source missing from the result, or a
returned facility skipped), else ``ok``.
Alert/notification problems never change the run outcome.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import time
import traceback
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from storagemon.adapters import get_adapter_class
from storagemon.adapters.base import (
    Adapter,
    FetchRecord,
    ForbiddenRequest,
    MemoryKV,
    SourceBlocked,
    SourceError,
    SourceLayoutChanged,
    SourceResult,
)
from storagemon.alerts import AlertManager, Notifier
from storagemon.checks import run_alert_actions
from storagemon.config import Settings, get_settings
from storagemon.db.models import RUN_TRIGGERS, ScrapeRun, Source
from storagemon.db.session import DbKV, SessionFactory, session_scope
from storagemon.http import PoliteClient
from storagemon.ingest import IngestResult, ingest_source_result, store_raw_payloads
from storagemon.seed import source_config
from storagemon.timeutil import ensure_utc_naive, now_utc

log = logging.getLogger(__name__)

ERROR_TEXT_MAX = 8000


@dataclass
class RunOutcome:
    run_id: int
    source_key: str
    status: str
    started_at: datetime
    finished_at: datetime
    requests_count: int = 0
    bytes_total: int = 0
    listings_count: int = 0
    events_count: int = 0
    error_text: str | None = None
    warnings: list[str] = field(default_factory=list)
    ingest: IngestResult | None = None
    result: SourceResult | None = None


def _json_default(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bytes):
        return None
    raise TypeError(f"not JSON serialisable: {type(value).__name__}")


def source_result_to_dict(result: SourceResult) -> dict[str, Any]:
    """JSON-able dict of a SourceResult; fetch bodies are replaced by ``body_size``."""
    data = dataclasses.asdict(result)
    for fetch in data["fetches"]:
        body = fetch.pop("body")
        fetch["body_size"] = None if body is None else len(body)
    return json.loads(json.dumps(data, default=_json_default, ensure_ascii=False))


def source_result_to_json(result: SourceResult, indent: int | None = 2) -> str:
    return json.dumps(source_result_to_dict(result), indent=indent, ensure_ascii=False)


def _make_client(adapter_cls: type[Adapter], client: PoliteClient | None, settings: Settings) -> tuple[PoliteClient, bool]:
    if client is None:
        return PoliteClient(settings=settings, denylist=adapter_cls.DENYLIST, allowlist=adapter_cls.ALLOWLIST), True
    client.set_rules(adapter_cls.DENYLIST, adapter_cls.ALLOWLIST)
    return client, False


def run_source(
    session_factory: SessionFactory | None,
    source_key: str,
    trigger: str = "cli",
    now: datetime | None = None,
    client: PoliteClient | None = None,
    dry_run: bool = False,
    *,
    settings: Settings | None = None,
    notifier: Notifier | None = None,
    registry_path: str | Path | None = None,
) -> RunOutcome | dict[str, Any]:
    """Run one source.

    ``dry_run=True``: config comes from sources.yaml (``registry_path`` overrides the packaged file;
    no DB access, ``session_factory`` may be None),
    adapter gets an in-memory KV, and the SourceResult is returned as a JSON-able dict. Errors
    propagate. Otherwise returns a RunOutcome (errors are captured into the run row).
    An injected ``client`` gets the adapter's deny/allow lists applied and is not closed.
    """
    if trigger not in RUN_TRIGGERS:
        raise ValueError(f"trigger must be one of {RUN_TRIGGERS}, got {trigger!r}")
    settings = settings or get_settings()
    now = ensure_utc_naive(now) if now is not None else now_utc()
    if dry_run:
        return _dry_run(source_key, now, client, settings, registry_path)
    if session_factory is None:
        raise ValueError("session_factory is required unless dry_run=True")

    with session_scope(session_factory) as session:
        source = session.get(Source, source_key)
        if source is None:
            raise KeyError(f"unknown source {source_key!r} (run `storagemon seed`?)")
        adapter_name, params = source.adapter, dict(source.params or {})
        run = ScrapeRun(source_key=source_key, trigger=trigger, started_at=now, status="running")
        session.add(run)
        session.flush()
        run_id = run.id

    t0 = time.monotonic()
    status = "ok"
    error_text: str | None = None
    result: SourceResult | None = None
    ingest: IngestResult | None = None
    warnings: list[str] = []
    fetches: list[FetchRecord] = []
    own_client = False
    polite: PoliteClient | None = None
    fetch_start = 0
    try:
        try:
            adapter_cls = get_adapter_class(adapter_name)
        except KeyError as exc:
            raise SourceError(str(exc.args[0]) if exc.args else str(exc)) from None
        polite, own_client = _make_client(adapter_cls, client, settings)
        fetch_start = len(polite.fetches)
        adapter = adapter_cls(source_key, params, kv=DbKV(session_factory))
        collected = adapter.collect(polite, now)
        if not isinstance(collected, SourceResult):
            raise SourceError(f"adapter returned {type(collected).__name__}, expected SourceResult")
        if collected.source_key != source_key:
            warnings.append(f"adapter returned source_key {collected.source_key!r}, using {source_key!r}")
            collected.source_key = source_key
        result = collected
    except SourceBlocked as exc:
        status, error_text = "blocked", f"blocked: {exc}"
    except SourceLayoutChanged as exc:
        status, error_text = "failed", f"layout changed: {exc}"
    except ForbiddenRequest as exc:
        status, error_text = "failed", f"forbidden request: {exc}"
    except SourceError as exc:
        status, error_text = "failed", f"source error: {exc}"
    except Exception as exc:  # noqa: BLE001 - adapter bugs must not kill the scheduler
        status = "failed"
        error_text = f"unexpected {type(exc).__name__}: {exc}\n{traceback.format_exc()}"
    finally:
        if polite is not None:
            fetches = polite.fetches[fetch_start:]
            if own_client:
                polite.close()
    if not fetches and result is not None:
        fetches = list(result.fetches)

    try:
        store_raw_payloads(session_factory, run_id, fetches, now, settings.store_raw)
    except Exception as exc:  # noqa: BLE001
        log.exception("raw payload storage failed for run %s", run_id)
        warnings.append(f"raw payload storage failed: {type(exc).__name__}: {exc}")

    if result is not None and status == "ok":
        warnings.extend(result.warnings)
        try:
            ingest = ingest_source_result(session_factory, run_id, result, now, settings)
            warnings.extend(ingest.warnings)
            if ingest.has_unaccepted_anomaly:
                status = "anomaly"
            elif ingest.is_partial:
                status = "partial"
        except Exception as exc:  # noqa: BLE001
            log.exception("ingest failed for run %s", run_id)
            status = "failed"
            error_text = f"ingest error {type(exc).__name__}: {exc}\n{traceback.format_exc()}"

    finished_at = now + timedelta(seconds=time.monotonic() - t0)
    listings_count = ingest.listings_count if ingest else 0
    with session_scope(session_factory) as session:
        run = session.get(ScrapeRun, run_id)
        assert run is not None
        run.finished_at = finished_at
        run.status = status
        run.requests_count = len(fetches)
        run.bytes_total = sum(len(f.body or b"") for f in fetches)
        run.listings_count = listings_count
        run.error_text = error_text[:ERROR_TEXT_MAX] if error_text else None
        run.warnings = warnings or None
    log.info("run %s source=%s status=%s listings=%s requests=%s", run_id, source_key, status, listings_count, len(fetches))

    try:
        with session_factory() as session:
            run = session.get(ScrapeRun, run_id)
            actions = run_alert_actions(session, run, ingest) if run is not None else []
        AlertManager(session_factory, notifier=notifier, settings=settings).apply(actions, now)
    except Exception:  # noqa: BLE001
        log.exception("alert processing failed for run %s", run_id)

    return RunOutcome(
        run_id=run_id,
        source_key=source_key,
        status=status,
        started_at=now,
        finished_at=finished_at,
        requests_count=len(fetches),
        bytes_total=sum(len(f.body or b"") for f in fetches),
        listings_count=listings_count,
        events_count=ingest.events_count if ingest else 0,
        error_text=error_text,
        warnings=warnings,
        ingest=ingest,
        result=result,
    )


def _dry_run(
    source_key: str,
    now: datetime,
    client: PoliteClient | None,
    settings: Settings,
    registry_path: str | Path | None,
) -> dict[str, Any]:
    cfg = source_config(source_key, registry_path)
    adapter_cls = get_adapter_class(cfg["adapter"])
    polite, own_client = _make_client(adapter_cls, client, settings)
    try:
        adapter = adapter_cls(source_key, dict(cfg.get("params") or {}), kv=MemoryKV())
        result = adapter.collect(polite, now)
        if not result.fetches:
            result.fetches = list(polite.fetches)
        return source_result_to_dict(result)
    finally:
        if own_client:
            polite.close()
