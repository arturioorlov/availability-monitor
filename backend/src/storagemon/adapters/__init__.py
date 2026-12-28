"""Adapter registry.

Every module in this package is imported lazily on the first lookup (``autoload``); a module that
fails to import is logged and skipped so one broken adapter never disables the others.
Adapter modules register themselves with ``@register("<name>")``; the name is what
``sources.yaml`` puts in ``adapter:``.
"""

from __future__ import annotations

import importlib
import logging
import pkgutil
from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from storagemon.adapters.base import Adapter

log = logging.getLogger(__name__)

_REGISTRY: dict[str, type["Adapter"]] = {}
_SKIP_MODULES = {"base"}
_autoloaded = False
import_errors: dict[str, str] = {}


def register(name: str) -> Callable[[type["Adapter"]], type["Adapter"]]:
    def decorator(cls: type["Adapter"]) -> type["Adapter"]:
        existing = _REGISTRY.get(name)
        if existing is not None and existing is not cls:
            log.warning("adapter name %r re-registered: %s replaces %s", name, cls, existing)
        cls.name = name
        _REGISTRY[name] = cls
        return cls

    return decorator


def autoload(force: bool = False) -> None:
    global _autoloaded
    if _autoloaded and not force:
        return
    _autoloaded = True
    for mod in pkgutil.iter_modules(__path__):
        if mod.name.startswith("_") or mod.name in _SKIP_MODULES:
            continue
        full_name = f"{__name__}.{mod.name}"
        try:
            importlib.import_module(full_name)
        except Exception as exc:  # noqa: BLE001 - one broken adapter must not break the rest
            import_errors[mod.name] = f"{type(exc).__name__}: {exc}"
            log.exception("failed to import adapter module %s", full_name)


def registered() -> dict[str, type["Adapter"]]:
    autoload()
    return dict(_REGISTRY)


def get_adapter_class(name: str) -> type["Adapter"]:
    autoload()
    try:
        return _REGISTRY[name]
    except KeyError:
        hint = f" (import error: {import_errors[name]})" if name in import_errors else ""
        raise KeyError(f"unknown adapter {name!r}{hint}; registered: {sorted(_REGISTRY)}") from None


get_adapter = get_adapter_class
