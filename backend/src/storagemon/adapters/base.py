"""Adapter contract, observations and shared exceptions."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, ClassVar, Literal, Protocol, get_args, runtime_checkable

if TYPE_CHECKING:
    from storagemon.http import PoliteClient

Status = Literal["available", "rented", "reserve_from", "waitlist", "listed", "unknown"]
Category = Literal["indoor_heated", "indoor_unheated", "container", "drive_in", "parking", "other"]
Granularity = Literal["unit", "type"]

STATUSES: tuple[str, ...] = get_args(Status)
CATEGORIES: tuple[str, ...] = get_args(Category)
GRANULARITIES: tuple[str, ...] = get_args(Granularity)


class SourceError(Exception):
    """Collection failed for a reason other than blocking or layout change."""


class SourceBlocked(SourceError):
    """HTTP 403 or a Cloudflare challenge (``cf-mitigated: challenge``)."""


class SourceLayoutChanged(SourceError):
    """The page/API structure is not recognised (parse found nothing it understands)."""


class ForbiddenRequest(SourceError):
    """A request matched the denylist (booking/checkout/login/...) and was not sent."""


@dataclass
class ListingObs:
    external_id: str
    granularity: Granularity
    name: str
    category: Category
    size_m2: float | None = None
    volume_m3: float | None = None
    price_nok: int | None = None
    promo_price_nok: int | None = None
    promo_text: str | None = None
    status: Status = "unknown"
    available: bool | None = None
    available_count: int | None = None
    total_count: int | None = None
    capacity_lower_bound: int | None = None
    available_from: date | None = None
    raw_status: str | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class FacilitySnapshot:
    facility_key: str
    listings: list[ListingObs]
    complete_catalog: bool
    meta: dict = field(default_factory=dict)


@dataclass
class FetchRecord:
    url: str
    method: str
    status_code: int
    elapsed_ms: int
    content_sha256: str
    body: bytes | None
    content_type: str | None


@dataclass
class SourceResult:
    source_key: str
    facilities: list[FacilitySnapshot]
    fetches: list[FetchRecord]
    warnings: list[str] = field(default_factory=list)


@runtime_checkable
class KV(Protocol):
    """Small persistent JSON key-value store (DB-backed in production: ``storagemon.db.session.DbKV``)."""

    def get(self, key: str) -> Any | None: ...

    def set(self, key: str, value: Any) -> None: ...


class MemoryKV:
    """In-memory KV used for dry runs and tests."""

    def __init__(self, initial: dict[str, Any] | None = None) -> None:
        self.data: dict[str, Any] = dict(initial or {})

    def get(self, key: str) -> Any | None:
        return self.data.get(key)

    def set(self, key: str, value: Any) -> None:
        self.data[key] = value


class Adapter(ABC):
    name: ClassVar[str]
    DEFAULT_PARAMS: ClassVar[dict] = {}
    # Regexes (re.search, case-insensitive, full URL). DENYLIST always applies; ALLOWLIST only
    # exempts URLs from the global denylist in storagemon.http.GLOBAL_DENYLIST.
    DENYLIST: ClassVar[list[str]] = []
    ALLOWLIST: ClassVar[list[str]] = []

    def __init__(self, source_key: str, params: dict, kv: KV | None = None) -> None:
        self.source_key = source_key
        self.params: dict = {**self.DEFAULT_PARAMS, **(params or {})}
        self.kv: KV = kv if kv is not None else MemoryKV()

    def kv_key(self, suffix: str) -> str:
        return f"adapter:{self.source_key}:{suffix}"

    @abstractmethod
    def collect(self, client: "PoliteClient", now: datetime) -> SourceResult: ...


def listing_obs_from_dict(data: dict[str, Any]) -> ListingObs:
    """Build a ListingObs from a plain dict (JSON/YAML); ISO strings are accepted for available_from."""
    values = dict(data)
    values.setdefault("granularity", "type")
    values.setdefault("category", "other")
    values.setdefault("name", str(values.get("external_id", "")))
    af = values.get("available_from")
    if isinstance(af, str):
        values["available_from"] = date.fromisoformat(af)
    elif isinstance(af, datetime):
        values["available_from"] = af.date()
    return ListingObs(**values)
