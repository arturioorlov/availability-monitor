import pkgutil
from datetime import date, datetime

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

import storagemon.adapters as adapters_pkg
from storagemon.adapters import get_adapter, get_adapter_class, register, registered
from storagemon.adapters.base import (
    KV,
    Adapter,
    ForbiddenRequest,
    ListingObs,
    MemoryKV,
    SourceBlocked,
    SourceError,
    SourceLayoutChanged,
    SourceResult,
    listing_obs_from_dict,
)
from storagemon.adapters.fake import FakeAdapter
from storagemon.db.models import Facility
from storagemon.db.session import DbKV, make_engine, session_scope


def test_exception_hierarchy():
    for exc in (SourceBlocked, SourceLayoutChanged, ForbiddenRequest):
        assert issubclass(exc, SourceError)


def test_registry_contains_fake():
    assert registered()["fake"] is FakeAdapter
    assert get_adapter_class("fake") is FakeAdapter
    assert get_adapter("fake") is FakeAdapter
    assert FakeAdapter.name == "fake"


def test_unknown_adapter_raises_key_error():
    with pytest.raises(KeyError, match="unknown adapter 'nope'"):
        get_adapter_class("nope")


def test_register_sets_name():
    @register("test_registry_tmp")
    class TmpAdapter(Adapter):
        def collect(self, client, now):
            return SourceResult(self.source_key, [], [])

    assert TmpAdapter.name == "test_registry_tmp"
    assert get_adapter_class("test_registry_tmp") is TmpAdapter


def test_autoload_skips_broken_module(monkeypatch):
    real = list(pkgutil.iter_modules(adapters_pkg.__path__))
    broken = pkgutil.ModuleInfo(real[0].module_finder, "does_not_exist_xyz", False)
    monkeypatch.setattr(adapters_pkg.pkgutil, "iter_modules", lambda path: [broken, *real])
    adapters_pkg.autoload(force=True)
    assert "does_not_exist_xyz" in adapters_pkg.import_errors
    assert get_adapter_class("fake") is FakeAdapter
    adapters_pkg.import_errors.pop("does_not_exist_xyz")


def test_adapter_params_merge_and_kv_default():
    class ParamAdapter(Adapter):
        name = "param"
        DEFAULT_PARAMS = {"a": 1, "b": 2}

        def collect(self, client, now):
            raise NotImplementedError

    adapter = ParamAdapter("src", {"b": 3, "c": 4})
    assert adapter.params == {"a": 1, "b": 3, "c": 4}
    assert ParamAdapter.DEFAULT_PARAMS == {"a": 1, "b": 2}
    assert isinstance(adapter.kv, MemoryKV) and isinstance(adapter.kv, KV)
    assert adapter.kv_key("token") == "adapter:src:token"
    adapter.kv.set("x", {"y": 1})
    assert adapter.kv.get("x") == {"y": 1} and adapter.kv.get("missing") is None


def test_listing_obs_from_dict_defaults_and_dates():
    obs = listing_obs_from_dict({"external_id": "A1", "available_from": "2026-10-01", "price_nok": 100})
    assert obs == ListingObs(
        external_id="A1", granularity="type", name="A1", category="other", price_nok=100,
        available_from=date(2026, 10, 1),
    )


def test_fake_adapter_collect_and_raise(make_client):
    client = make_client(lambda r: __import__("httpx").Response(200, text="x"))
    adapter = FakeAdapter(
        "fake-src",
        {
            "fetch": ["https://example.test/a"],
            "facilities": [{"facility_key": "f", "complete_catalog": False, "listings": [{"external_id": "u1"}]}],
            "warnings": ["w"],
        },
    )
    result = adapter.collect(client, datetime(2026, 9, 17))
    assert result.facilities[0].listings[0].external_id == "u1"
    assert result.facilities[0].complete_catalog is False
    assert len(result.fetches) == 1 and result.warnings == ["w"]
    with pytest.raises(SourceBlocked):
        FakeAdapter("fake-src", {"raise": "blocked"}).collect(client, datetime(2026, 9, 17))


def test_db_kv_roundtrip(session_factory):
    kv = DbKV(session_factory)
    assert kv.get("k") is None
    kv.set("k", {"token": "abc", "n": [1, 2]})
    assert kv.get("k") == {"token": "abc", "n": [1, 2]}
    kv.set("k", "unicode-é")
    assert kv.get("k") == "unicode-é"
    kv.delete("k")
    assert kv.get("k") is None


def test_sqlite_foreign_keys_enforced(session_factory):
    with pytest.raises(IntegrityError):
        with session_scope(session_factory) as s:
            s.add(Facility(key="orphan", operator_id=999, name="x", district_key="nowhere", active=True))


def test_in_memory_engine_shares_connection():
    engine = make_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text("create table t (x int)"))
        conn.execute(text("insert into t values (1)"))
    with engine.connect() as conn:
        assert conn.execute(text("select x from t")).scalar() == 1
    engine.dispose()
