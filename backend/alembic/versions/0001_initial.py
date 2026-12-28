"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-09-17

Types are defined locally (not imported from storagemon.db.models) so this migration stays
stable when the models evolve.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision: str = "0001_initial"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OPTS = {"mysql_engine": "InnoDB", "mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_unicode_ci"}


def dt() -> sa.types.TypeEngine:
    return sa.DateTime().with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb")


def big_id() -> sa.types.TypeEngine:
    return sa.BigInteger().with_variant(sa.Integer(), "sqlite")


def long_blob() -> sa.types.TypeEngine:
    return sa.LargeBinary().with_variant(mysql.LONGBLOB(), "mysql", "mariadb")


def upgrade() -> None:
    op.create_table(
        "districts",
        sa.Column("key", sa.String(32), nullable=False),
        sa.Column("name_ru", sa.String(128), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("key", name="pk_districts"),
        **OPTS,
    )
    op.create_table(
        "operators",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("website", sa.String(512), nullable=True),
        sa.Column("org_nr", sa.String(32), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_operators"),
        sa.UniqueConstraint("key", name="uq_operators_key"),
        **OPTS,
    )
    op.create_table(
        "sources",
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("adapter", sa.String(64), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("base_interval_min", sa.Integer(), nullable=False),
        sa.Column("peak_interval_min", sa.Integer(), nullable=False),
        sa.Column("quiet_start_hour", sa.Integer(), nullable=True),
        sa.Column("quiet_end_hour", sa.Integer(), nullable=True),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("key", name="pk_sources"),
        **OPTS,
    )
    op.create_table(
        "facilities",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("operator_id", sa.Integer(), nullable=False),
        sa.Column("source_key", sa.String(64), nullable=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("address", sa.String(255), nullable=True),
        sa.Column("district_key", sa.String(32), nullable=False),
        sa.Column("lat", sa.Double(), nullable=True),
        sa.Column("lon", sa.Double(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("complete_catalog_hint", sa.Boolean(), nullable=True),
        sa.Column("min_listings_expected", sa.Integer(), nullable=True),
        sa.Column("capacity_units_known", sa.Integer(), nullable=True),
        sa.Column("capacity_m2_est", sa.Double(), nullable=True),
        sa.Column("opened_on", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_facilities"),
        sa.UniqueConstraint("key", name="uq_facilities_key"),
        sa.ForeignKeyConstraint(["operator_id"], ["operators.id"], name="fk_facilities_operator_id_operators"),
        sa.ForeignKeyConstraint(["source_key"], ["sources.key"], name="fk_facilities_source_key_sources"),
        sa.ForeignKeyConstraint(["district_key"], ["districts.key"], name="fk_facilities_district_key_districts"),
        **OPTS,
    )
    op.create_table(
        "scrape_runs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("source_key", sa.String(64), nullable=False),
        sa.Column("trigger", sa.Enum("schedule", "manual", "cli", name="run_trigger"), nullable=False),
        sa.Column("started_at", dt(), nullable=False),
        sa.Column("finished_at", dt(), nullable=True),
        sa.Column(
            "status",
            sa.Enum("running", "ok", "partial", "anomaly", "blocked", "failed", name="run_status"),
            nullable=False,
        ),
        sa.Column("requests_count", sa.Integer(), nullable=False),
        sa.Column("bytes_total", sa.BigInteger(), nullable=False),
        sa.Column("listings_count", sa.Integer(), nullable=False),
        sa.Column("error_text", sa.Text(), nullable=True),
        sa.Column("warnings", sa.JSON(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_scrape_runs"),
        sa.ForeignKeyConstraint(["source_key"], ["sources.key"], name="fk_scrape_runs_source_key_sources"),
        **OPTS,
    )
    op.create_index("ix_scrape_runs_source_key_started_at", "scrape_runs", ["source_key", "started_at"])

    op.create_table(
        "raw_payloads",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("run_id", sa.Integer(), nullable=False),
        sa.Column("url", sa.String(1024), nullable=False),
        sa.Column("method", sa.String(8), nullable=False),
        sa.Column("status_code", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.CHAR(64), nullable=False),
        sa.Column("body_gz", long_blob(), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("fetched_at", dt(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_raw_payloads"),
        sa.ForeignKeyConstraint(["run_id"], ["scrape_runs.id"], name="fk_raw_payloads_run_id_scrape_runs"),
        **OPTS,
    )
    op.create_index("ix_raw_payloads_sha256", "raw_payloads", ["sha256"])
    op.create_index("ix_raw_payloads_url", "raw_payloads", ["url"], mysql_length=255)

    op.create_table(
        "listings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("facility_id", sa.Integer(), nullable=False),
        sa.Column("external_id", sa.String(255), nullable=False),
        sa.Column("granularity", sa.String(8), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("size_m2", sa.Double(), nullable=True),
        sa.Column("volume_m3", sa.Double(), nullable=True),
        sa.Column("first_seen_at", dt(), nullable=False),
        sa.Column("last_seen_at", dt(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_listings"),
        sa.UniqueConstraint("facility_id", "external_id", name="uq_listings_facility_id_external_id"),
        sa.ForeignKeyConstraint(["facility_id"], ["facilities.id"], name="fk_listings_facility_id_facilities"),
        **OPTS,
    )
    op.create_table(
        "observations",
        sa.Column("id", big_id(), autoincrement=True, nullable=False),
        sa.Column("run_id", sa.Integer(), nullable=False),
        sa.Column("listing_id", sa.Integer(), nullable=False),
        sa.Column("observed_at", dt(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("available", sa.Boolean(), nullable=True),
        sa.Column("available_count", sa.Integer(), nullable=True),
        sa.Column("total_count", sa.Integer(), nullable=True),
        sa.Column("capacity_lower_bound", sa.Integer(), nullable=True),
        sa.Column("price_nok", sa.Integer(), nullable=True),
        sa.Column("promo_price_nok", sa.Integer(), nullable=True),
        sa.Column("promo_text", sa.String(500), nullable=True),
        sa.Column("available_from", sa.Date(), nullable=True),
        sa.Column("raw_status", sa.String(1000), nullable=True),
        sa.Column("extra", sa.JSON(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_observations"),
        sa.ForeignKeyConstraint(["run_id"], ["scrape_runs.id"], name="fk_observations_run_id_scrape_runs"),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], name="fk_observations_listing_id_listings"),
        **OPTS,
    )
    op.create_index("ix_observations_listing_id_observed_at", "observations", ["listing_id", "observed_at"])
    op.create_index("ix_observations_run_id", "observations", ["run_id"])

    op.create_table(
        "listing_state",
        sa.Column("listing_id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("present", sa.Boolean(), nullable=False),
        sa.Column("absent_since", dt(), nullable=True),
        sa.Column("absence_confirmed", sa.Boolean(), nullable=False),
        sa.Column("last_observation_id", big_id(), nullable=True),
        sa.Column("last_seen_at", dt(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("available", sa.Boolean(), nullable=True),
        sa.Column("available_count", sa.Integer(), nullable=True),
        sa.Column("price_nok", sa.Integer(), nullable=True),
        sa.Column("promo_price_nok", sa.Integer(), nullable=True),
        sa.Column("promo_text", sa.String(500), nullable=True),
        sa.Column("available_from", sa.Date(), nullable=True),
        sa.PrimaryKeyConstraint("listing_id", name="pk_listing_state"),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], name="fk_listing_state_listing_id_listings"),
        sa.ForeignKeyConstraint(
            ["last_observation_id"], ["observations.id"], name="fk_listing_state_last_observation_id_observations"
        ),
        **OPTS,
    )
    op.create_table(
        "facility_snapshots",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("run_id", sa.Integer(), nullable=False),
        sa.Column("facility_id", sa.Integer(), nullable=False),
        sa.Column("observed_at", dt(), nullable=False),
        sa.Column("listings_present", sa.Integer(), nullable=False),
        sa.Column("listings_available", sa.Integer(), nullable=False),
        sa.Column("units_available_sum", sa.Integer(), nullable=True),
        sa.Column("complete_catalog", sa.Boolean(), nullable=False),
        sa.Column("meta", sa.JSON(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_facility_snapshots"),
        sa.ForeignKeyConstraint(["run_id"], ["scrape_runs.id"], name="fk_facility_snapshots_run_id_scrape_runs"),
        sa.ForeignKeyConstraint(
            ["facility_id"], ["facilities.id"], name="fk_facility_snapshots_facility_id_facilities"
        ),
        **OPTS,
    )
    op.create_index(
        "ix_facility_snapshots_facility_id_observed_at", "facility_snapshots", ["facility_id", "observed_at"]
    )

    op.create_table(
        "events",
        sa.Column("id", big_id(), autoincrement=True, nullable=False),
        sa.Column("detected_at", dt(), nullable=False),
        sa.Column("run_id", sa.Integer(), nullable=True),
        sa.Column("facility_id", sa.Integer(), nullable=False),
        sa.Column("listing_id", sa.Integer(), nullable=True),
        sa.Column("type", sa.String(40), nullable=False),
        sa.Column("severity", sa.Enum("info", "minor", "major", name="event_severity"), nullable=False),
        sa.Column("old_value", sa.JSON(), nullable=True),
        sa.Column("new_value", sa.JSON(), nullable=True),
        sa.Column("message", sa.String(500), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_events"),
        sa.ForeignKeyConstraint(["run_id"], ["scrape_runs.id"], name="fk_events_run_id_scrape_runs"),
        sa.ForeignKeyConstraint(["facility_id"], ["facilities.id"], name="fk_events_facility_id_facilities"),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], name="fk_events_listing_id_listings"),
        **OPTS,
    )
    op.create_index("ix_events_facility_id_detected_at", "events", ["facility_id", "detected_at"])
    op.create_index("ix_events_type_detected_at", "events", ["type", "detected_at"])

    op.create_table(
        "manual_observations",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("facility_id", sa.Integer(), nullable=False),
        sa.Column("observed_on", sa.Date(), nullable=False),
        sa.Column(
            "method", sa.Enum("call", "email", "visit", "web", "other", name="manual_method"), nullable=False
        ),
        sa.Column("summary", sa.String(500), nullable=False),
        sa.Column("availability_text", sa.Text(), nullable=True),
        sa.Column("prices", sa.JSON(), nullable=True),
        sa.Column("capacity_units", sa.Integer(), nullable=True),
        sa.Column("capacity_m2", sa.Double(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", dt(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_manual_observations"),
        sa.ForeignKeyConstraint(
            ["facility_id"], ["facilities.id"], name="fk_manual_observations_facility_id_facilities"
        ),
        **OPTS,
    )
    op.create_table(
        "alerts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("fingerprint", sa.String(128), nullable=False),
        sa.Column("kind", sa.String(64), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("first_at", dt(), nullable=False),
        sa.Column("last_at", dt(), nullable=False),
        sa.Column("last_sent_at", dt(), nullable=True),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("resolved_at", dt(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_alerts"),
        sa.UniqueConstraint("fingerprint", name="uq_alerts_fingerprint"),
        **OPTS,
    )
    op.create_table(
        "app_kv",
        sa.Column("key", sa.String(128), nullable=False),
        sa.Column("value", sa.JSON(), nullable=True),
        sa.Column("updated_at", dt(), nullable=False),
        sa.PrimaryKeyConstraint("key", name="pk_app_kv"),
        **OPTS,
    )


def downgrade() -> None:
    for table in (
        "app_kv",
        "alerts",
        "manual_observations",
        "events",
        "facility_snapshots",
        "listing_state",
        "observations",
        "listings",
        "raw_payloads",
        "scrape_runs",
        "facilities",
        "sources",
        "operators",
        "districts",
    ):
        op.drop_table(table)
