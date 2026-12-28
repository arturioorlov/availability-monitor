"""Sync ``sources.yaml`` into the DB (idempotent upsert).

Rules: YAML wins for every config field (absent optional fields reset to their default);
nothing is ever deleted; DB facilities missing from YAML get ``active=false`` and DB sources
missing from YAML get ``enabled=false``. Districts/operators missing from YAML are left as is.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from storagemon.db.models import District, Facility, Operator, Source
from storagemon.db.session import SessionFactory, session_scope

log = logging.getLogger(__name__)

DEFAULT_REGISTRY_PATH = Path(__file__).with_name("sources.yaml")


@dataclass
class SeedReport:
    created: dict[str, int] = field(default_factory=dict)
    updated: dict[str, int] = field(default_factory=dict)
    deactivated_facilities: list[str] = field(default_factory=list)
    disabled_sources: list[str] = field(default_factory=list)

    def _bump(self, bucket: dict[str, int], table: str) -> None:
        bucket[table] = bucket.get(table, 0) + 1

    def summary(self) -> str:
        return (
            f"created={self.created} updated={self.updated} "
            f"deactivated_facilities={self.deactivated_facilities} disabled_sources={self.disabled_sources}"
        )


def load_registry(path: str | Path | None = None) -> dict[str, list[dict[str, Any]]]:
    """Parse and validate the registry YAML (referential integrity, required keys, duplicates)."""
    path = Path(path) if path is not None else DEFAULT_REGISTRY_PATH
    with path.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh) or {}
    registry = {name: list(data.get(name) or []) for name in ("districts", "operators", "sources", "facilities")}
    _validate(registry)
    return registry


def source_config(source_key: str, path: str | Path | None = None) -> dict[str, Any]:
    """The YAML entry for one source (used by dry runs, which must not touch the DB)."""
    for item in load_registry(path)["sources"]:
        if item["key"] == source_key:
            return item
    raise KeyError(f"source {source_key!r} not found in registry")


def _validate(reg: dict[str, list[dict[str, Any]]]) -> None:
    required = {
        "districts": ("key", "name_ru"),
        "operators": ("key", "name"),
        "sources": ("key", "adapter", "base_interval_min", "peak_interval_min"),
        "facilities": ("key", "operator", "name", "district"),
    }
    keys: dict[str, set[str]] = {}
    for section, fields in required.items():
        seen: set[str] = set()
        for item in reg[section]:
            missing = [f for f in fields if item.get(f) in (None, "")]
            if missing:
                raise ValueError(f"{section}: entry {item.get('key')!r} missing {missing}")
            if item["key"] in seen:
                raise ValueError(f"{section}: duplicate key {item['key']!r}")
            seen.add(item["key"])
        keys[section] = seen
    for fac in reg["facilities"]:
        if fac["operator"] not in keys["operators"]:
            raise ValueError(f"facility {fac['key']!r}: unknown operator {fac['operator']!r}")
        if fac["district"] not in keys["districts"]:
            raise ValueError(f"facility {fac['key']!r}: unknown district {fac['district']!r}")
        if fac.get("source") is not None and fac["source"] not in keys["sources"]:
            raise ValueError(f"facility {fac['key']!r}: unknown source {fac['source']!r}")
    for src in reg["sources"]:
        for hour_field in ("quiet_start_hour", "quiet_end_hour"):
            hour = src.get(hour_field)
            if hour is not None and not 0 <= int(hour) <= 23:
                raise ValueError(f"source {src['key']!r}: {hour_field} must be 0..23")
        if src.get("params") is not None and not isinstance(src["params"], dict):
            raise ValueError(f"source {src['key']!r}: params must be a mapping")


def _as_date(value: Any) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value))


def _as_float(value: Any) -> float | None:
    return None if value is None or value == "" else float(value)


def _as_int(value: Any) -> int | None:
    return None if value is None or value == "" else int(value)


def _as_str(value: Any) -> str | None:
    return None if value is None else str(value)


def _apply(obj: Any, values: dict[str, Any]) -> bool:
    changed = False
    for attr, value in values.items():
        if getattr(obj, attr) != value:
            setattr(obj, attr, value)
            changed = True
    return changed


def sync(session_factory: SessionFactory, path: str | Path | None = None) -> SeedReport:
    """Upsert the registry into the DB in one transaction and return what changed."""
    registry = load_registry(path)
    report = SeedReport()
    with session_scope(session_factory) as session:
        _sync_districts(session, registry["districts"], report)
        _sync_operators(session, registry["operators"], report)
        _sync_sources(session, registry["sources"], report)
        _sync_facilities(session, registry["facilities"], report)
    log.info("seed sync: %s", report.summary())
    return report


def _upsert(session: Session, model: type, existing: Any, values: dict[str, Any], table: str, report: SeedReport) -> Any:
    if existing is None:
        obj = model(**values)
        session.add(obj)
        report._bump(report.created, table)
        return obj
    if _apply(existing, values):
        report._bump(report.updated, table)
    return existing


def _sync_districts(session: Session, items: list[dict[str, Any]], report: SeedReport) -> None:
    current = {d.key: d for d in session.scalars(select(District))}
    for i, item in enumerate(items):
        values = {
            "key": item["key"],
            "name_ru": str(item["name_ru"]),
            "sort_order": int(item.get("sort_order", i + 1)),
        }
        _upsert(session, District, current.get(item["key"]), values, "districts", report)
    session.flush()


def _sync_operators(session: Session, items: list[dict[str, Any]], report: SeedReport) -> None:
    current = {o.key: o for o in session.scalars(select(Operator))}
    for item in items:
        values = {
            "key": item["key"],
            "name": str(item["name"]),
            "website": _as_str(item.get("website")),
            "org_nr": _as_str(item.get("org_nr")),
            "notes": _as_str(item.get("notes")),
        }
        _upsert(session, Operator, current.get(item["key"]), values, "operators", report)
    session.flush()


def _sync_sources(session: Session, items: list[dict[str, Any]], report: SeedReport) -> None:
    current = {s.key: s for s in session.scalars(select(Source))}
    for item in items:
        values = {
            "key": item["key"],
            "adapter": str(item["adapter"]),
            "enabled": bool(item.get("enabled", True)),
            "base_interval_min": int(item["base_interval_min"]),
            "peak_interval_min": int(item["peak_interval_min"]),
            "quiet_start_hour": _as_int(item.get("quiet_start_hour")),
            "quiet_end_hour": _as_int(item.get("quiet_end_hour")),
            "params": dict(item.get("params") or {}),
            "notes": _as_str(item.get("notes")),
        }
        _upsert(session, Source, current.get(item["key"]), values, "sources", report)
    yaml_keys = {item["key"] for item in items}
    for key, src in current.items():
        if key not in yaml_keys and src.enabled:
            src.enabled = False
            report.disabled_sources.append(key)
    session.flush()


def _sync_facilities(session: Session, items: list[dict[str, Any]], report: SeedReport) -> None:
    operator_ids = {o.key: o.id for o in session.scalars(select(Operator))}
    current = {f.key: f for f in session.scalars(select(Facility))}
    for item in items:
        values = {
            "key": item["key"],
            "operator_id": operator_ids[item["operator"]],
            "source_key": _as_str(item.get("source")),
            "name": str(item["name"]),
            "address": _as_str(item.get("address")),
            "district_key": str(item["district"]),
            "lat": _as_float(item.get("lat")),
            "lon": _as_float(item.get("lon")),
            "active": bool(item.get("active", True)),
            "complete_catalog_hint": None
            if item.get("complete_catalog_hint") is None
            else bool(item["complete_catalog_hint"]),
            "min_listings_expected": _as_int(item.get("min_listings_expected")),
            "capacity_units_known": _as_int(item.get("capacity_units_known")),
            "capacity_m2_est": _as_float(item.get("capacity_m2_est")),
            "opened_on": _as_date(item.get("opened_on")),
            "notes": _as_str(item.get("notes")),
        }
        _upsert(session, Facility, current.get(item["key"]), values, "facilities", report)
    yaml_keys = {item["key"] for item in items}
    for key, fac in current.items():
        if key not in yaml_keys and fac.active:
            fac.active = False
            report.deactivated_facilities.append(key)
    session.flush()
