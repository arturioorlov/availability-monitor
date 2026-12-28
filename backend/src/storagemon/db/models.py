"""ORM models (spec §6). Portable between MariaDB (prod) and SQLite (tests).

All datetimes are naive UTC. Enumerated columns are native ENUMs on MariaDB and VARCHAR on SQLite.
The ORM class for ``facility_snapshots`` is ``FacilitySnapshotRow`` (``FacilitySnapshot`` is the
adapter dataclass).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    CHAR,
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Double,
    Enum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

MYSQL_TABLE_OPTS: dict[str, str] = {
    "mysql_engine": "InnoDB",
    "mysql_charset": "utf8mb4",
    "mysql_collate": "utf8mb4_unicode_ci",
}

NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

UtcDateTime = DateTime().with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb")
LongBlob = LargeBinary().with_variant(mysql.LONGBLOB(), "mysql", "mariadb")
# SQLite only auto-increments "INTEGER PRIMARY KEY", so BIGINT ids become INTEGER there.
BigId = BigInteger().with_variant(Integer(), "sqlite")

RUN_TRIGGERS = ("schedule", "manual", "cli")
RUN_STATUSES = ("running", "ok", "partial", "anomaly", "blocked", "failed")
SEVERITIES = ("info", "minor", "major")
MANUAL_METHODS = ("call", "email", "visit", "web", "other")

RunTrigger = Enum(*RUN_TRIGGERS, name="run_trigger")
RunStatus = Enum(*RUN_STATUSES, name="run_status")
Severity = Enum(*SEVERITIES, name="event_severity")
ManualMethod = Enum(*MANUAL_METHODS, name="manual_method")


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class District(Base):
    __tablename__ = "districts"
    __table_args__ = (MYSQL_TABLE_OPTS,)

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    name_ru: Mapped[str] = mapped_column(String(128))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class Operator(Base):
    __tablename__ = "operators"
    __table_args__ = (UniqueConstraint("key"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(255))
    website: Mapped[str | None] = mapped_column(String(512))
    org_nr: Mapped[str | None] = mapped_column(String(32))
    notes: Mapped[str | None] = mapped_column(Text)


class Source(Base):
    __tablename__ = "sources"
    __table_args__ = (MYSQL_TABLE_OPTS,)

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    adapter: Mapped[str] = mapped_column(String(64))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    base_interval_min: Mapped[int] = mapped_column(Integer)
    peak_interval_min: Mapped[int] = mapped_column(Integer)
    quiet_start_hour: Mapped[int | None] = mapped_column(Integer)
    quiet_end_hour: Mapped[int | None] = mapped_column(Integer)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    notes: Mapped[str | None] = mapped_column(Text)


class Facility(Base):
    __tablename__ = "facilities"
    __table_args__ = (UniqueConstraint("key"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(64))
    operator_id: Mapped[int] = mapped_column(ForeignKey("operators.id"))
    source_key: Mapped[str | None] = mapped_column(ForeignKey("sources.key"))
    name: Mapped[str] = mapped_column(String(255))
    address: Mapped[str | None] = mapped_column(String(255))
    district_key: Mapped[str] = mapped_column(ForeignKey("districts.key"))
    lat: Mapped[float | None] = mapped_column(Double)
    lon: Mapped[float | None] = mapped_column(Double)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    complete_catalog_hint: Mapped[bool | None] = mapped_column(Boolean)
    min_listings_expected: Mapped[int | None] = mapped_column(Integer)
    capacity_units_known: Mapped[int | None] = mapped_column(Integer)
    capacity_m2_est: Mapped[float | None] = mapped_column(Double)
    opened_on: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)


class ScrapeRun(Base):
    __tablename__ = "scrape_runs"
    __table_args__ = (Index(None, "source_key", "started_at"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_key: Mapped[str] = mapped_column(ForeignKey("sources.key"))
    trigger: Mapped[str] = mapped_column(RunTrigger)
    started_at: Mapped[datetime] = mapped_column(UtcDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    status: Mapped[str] = mapped_column(RunStatus, default="running")
    requests_count: Mapped[int] = mapped_column(Integer, default=0)
    bytes_total: Mapped[int] = mapped_column(BigInteger, default=0)
    listings_count: Mapped[int] = mapped_column(Integer, default=0)
    error_text: Mapped[str | None] = mapped_column(Text)
    warnings: Mapped[list[str] | None] = mapped_column(JSON)


class RawPayload(Base):
    __tablename__ = "raw_payloads"
    __table_args__ = (
        Index(None, "sha256"),
        Index(None, "url", mysql_length=255),
        MYSQL_TABLE_OPTS,
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("scrape_runs.id"))
    url: Mapped[str] = mapped_column(String(1024))
    method: Mapped[str] = mapped_column(String(8))
    status_code: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(CHAR(64))
    body_gz: Mapped[bytes | None] = mapped_column(LongBlob)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    fetched_at: Mapped[datetime] = mapped_column(UtcDateTime)


class Listing(Base):
    __tablename__ = "listings"
    __table_args__ = (UniqueConstraint("facility_id", "external_id"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(ForeignKey("facilities.id"))
    external_id: Mapped[str] = mapped_column(String(255))
    granularity: Mapped[str] = mapped_column(String(8))
    name: Mapped[str] = mapped_column(String(255))
    category: Mapped[str] = mapped_column(String(32))
    size_m2: Mapped[float | None] = mapped_column(Double)
    volume_m3: Mapped[float | None] = mapped_column(Double)
    first_seen_at: Mapped[datetime] = mapped_column(UtcDateTime)
    last_seen_at: Mapped[datetime] = mapped_column(UtcDateTime)


class Observation(Base):
    __tablename__ = "observations"
    __table_args__ = (
        Index(None, "listing_id", "observed_at"),
        Index(None, "run_id"),
        MYSQL_TABLE_OPTS,
    )

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("scrape_runs.id"))
    listing_id: Mapped[int] = mapped_column(ForeignKey("listings.id"))
    observed_at: Mapped[datetime] = mapped_column(UtcDateTime)
    status: Mapped[str] = mapped_column(String(32))
    available: Mapped[bool | None] = mapped_column(Boolean)
    available_count: Mapped[int | None] = mapped_column(Integer)
    total_count: Mapped[int | None] = mapped_column(Integer)
    capacity_lower_bound: Mapped[int | None] = mapped_column(Integer)
    price_nok: Mapped[int | None] = mapped_column(Integer)
    promo_price_nok: Mapped[int | None] = mapped_column(Integer)
    promo_text: Mapped[str | None] = mapped_column(String(500))
    available_from: Mapped[date | None] = mapped_column(Date)
    raw_status: Mapped[str | None] = mapped_column(String(1000))
    extra: Mapped[dict[str, Any] | None] = mapped_column(JSON)


class ListingState(Base):
    __tablename__ = "listing_state"
    __table_args__ = (MYSQL_TABLE_OPTS,)

    listing_id: Mapped[int] = mapped_column(ForeignKey("listings.id"), primary_key=True, autoincrement=False)
    present: Mapped[bool] = mapped_column(Boolean, default=True)
    absent_since: Mapped[datetime | None] = mapped_column(UtcDateTime)
    absence_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    last_observation_id: Mapped[int | None] = mapped_column(BigId, ForeignKey("observations.id"))
    last_seen_at: Mapped[datetime] = mapped_column(UtcDateTime)
    status: Mapped[str] = mapped_column(String(32))
    available: Mapped[bool | None] = mapped_column(Boolean)
    available_count: Mapped[int | None] = mapped_column(Integer)
    price_nok: Mapped[int | None] = mapped_column(Integer)
    promo_price_nok: Mapped[int | None] = mapped_column(Integer)
    promo_text: Mapped[str | None] = mapped_column(String(500))
    available_from: Mapped[date | None] = mapped_column(Date)


class FacilitySnapshotRow(Base):
    __tablename__ = "facility_snapshots"
    __table_args__ = (Index(None, "facility_id", "observed_at"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("scrape_runs.id"))
    facility_id: Mapped[int] = mapped_column(ForeignKey("facilities.id"))
    observed_at: Mapped[datetime] = mapped_column(UtcDateTime)
    listings_present: Mapped[int] = mapped_column(Integer)
    listings_available: Mapped[int] = mapped_column(Integer)
    units_available_sum: Mapped[int | None] = mapped_column(Integer)
    complete_catalog: Mapped[bool] = mapped_column(Boolean)
    meta: Mapped[dict[str, Any] | None] = mapped_column(JSON)


class Event(Base):
    __tablename__ = "events"
    __table_args__ = (
        Index(None, "facility_id", "detected_at"),
        Index(None, "type", "detected_at"),
        MYSQL_TABLE_OPTS,
    )

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    detected_at: Mapped[datetime] = mapped_column(UtcDateTime)
    run_id: Mapped[int | None] = mapped_column(ForeignKey("scrape_runs.id"))
    facility_id: Mapped[int] = mapped_column(ForeignKey("facilities.id"))
    listing_id: Mapped[int | None] = mapped_column(ForeignKey("listings.id"))
    type: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(Severity)
    old_value: Mapped[Any | None] = mapped_column(JSON)
    new_value: Mapped[Any | None] = mapped_column(JSON)
    message: Mapped[str] = mapped_column(String(500))


class ManualObservation(Base):
    __tablename__ = "manual_observations"
    __table_args__ = (MYSQL_TABLE_OPTS,)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(ForeignKey("facilities.id"))
    observed_on: Mapped[date] = mapped_column(Date)
    method: Mapped[str] = mapped_column(ManualMethod)
    summary: Mapped[str] = mapped_column(String(500))
    availability_text: Mapped[str | None] = mapped_column(Text)
    prices: Mapped[Any | None] = mapped_column(JSON)
    capacity_units: Mapped[int | None] = mapped_column(Integer)
    capacity_m2: Mapped[float | None] = mapped_column(Double)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (UniqueConstraint("fingerprint"), MYSQL_TABLE_OPTS)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fingerprint: Mapped[str] = mapped_column(String(128))
    kind: Mapped[str] = mapped_column(String(64))
    message: Mapped[str] = mapped_column(Text)
    first_at: Mapped[datetime] = mapped_column(UtcDateTime)
    last_at: Mapped[datetime] = mapped_column(UtcDateTime)
    last_sent_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    count: Mapped[int] = mapped_column(Integer, default=1)
    resolved_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class AppKV(Base):
    __tablename__ = "app_kv"
    __table_args__ = (MYSQL_TABLE_OPTS,)

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value: Mapped[Any | None] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(UtcDateTime)
