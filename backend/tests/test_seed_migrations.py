import pytest
import yaml
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import inspect

from storagemon.db.models import Base
from storagemon.db.session import make_engine
from storagemon.seed import DEFAULT_REGISTRY_PATH, load_registry, sync

from .conftest import BACKEND_DIR


# ---------------------------------------------------------------------------------------------
# seed
# ---------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("mutate", "message"),
    [
        (lambda d: d["facilities"][0].update(district="nowhere"), "unknown district"),
        (lambda d: d["facilities"][0].update(operator="nobody"), "unknown operator"),
        (lambda d: d["facilities"][0].update(source="nosource"), "unknown source"),
        (lambda d: d["sources"].append(dict(d["sources"][0])), "duplicate key"),
        (lambda d: d["sources"][0].update(quiet_start_hour=24), "0..23"),
        (lambda d: d["operators"][0].pop("name"), "missing"),
    ],
)
def test_registry_validation(tmp_path, mutate, message):
    data = yaml.safe_load(DEFAULT_REGISTRY_PATH.read_text(encoding="utf-8"))
    mutate(data)
    path = tmp_path / "bad.yaml"
    path.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        load_registry(path)


# ---------------------------------------------------------------------------------------------
# alembic
# ---------------------------------------------------------------------------------------------
def _alembic_config(url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["database_url"] = url
    cfg.attributes["configure_logger"] = False
    return cfg


def test_alembic_upgrade_matches_models(tmp_path):
    url = f"sqlite:///{(tmp_path / 'migrated.db').as_posix()}"
    command.upgrade(_alembic_config(url), "head")
    engine = make_engine(url)
    try:
        insp = inspect(engine)
        tables = set(insp.get_table_names()) - {"alembic_version"}
        assert tables == set(Base.metadata.tables)
        for name, table in Base.metadata.tables.items():
            assert {c["name"] for c in insp.get_columns(name)} == {c.name for c in table.columns}, name
            assert {i["name"] for i in insp.get_indexes(name)} == {i.name for i in table.indexes}, name
        with engine.connect() as conn:
            diffs = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
        assert diffs == []
        # seeding works on the migrated schema
        from storagemon.db.session import make_session_factory

        sync(make_session_factory(engine))
    finally:
        engine.dispose()
    command.downgrade(_alembic_config(url), "base")
    engine = make_engine(url)
    try:
        assert set(inspect(engine).get_table_names()) == {"alembic_version"}
    finally:
        engine.dispose()
