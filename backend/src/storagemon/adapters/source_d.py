"""Parse subscription products and capacity observations for supplied date windows."""

from __future__ import annotations

import html
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    Category,
    FacilitySnapshot,
    ListingObs,
    SourceLayoutChanged,
    SourceResult,
    Status,
)
from storagemon.http import PoliteClient
from storagemon.timeutil import to_oslo

STOREFRONT_AVAILABLE = "Ledig"
STOREFRONT_SOLD_OUT = "Utleid"

_SIZE_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:m2|m²|kvm)", re.IGNORECASE)
_VOLUME_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*kubikkmeter", re.IGNORECASE)
_BOOKING_DAYS_RE = re.compile(r'"productSubscriptionFixedBookingDays"\s*:\s*(\d+)')
_FIXED_START_RE = re.compile(r'"productSubscriptionFixedStartDate"\s*:\s*"([^"]*)"')
_RELEASE_RE = re.compile(r"storefront-v\.[\w.\-]+")


@dataclass(frozen=True)
class Product:
    id: int
    name: str
    slug: str | None
    subscription: bool
    monthly_price: int | None
    monthly_price_excl_vat: int | None
    custom_list_price: Any
    display_retail_price: bool
    has_variants: bool


@dataclass(frozen=True)
class ProductLocation:
    id: int
    name: str | None
    address: str | None
    start_time_id: int | None
    end_time_id: int | None


@dataclass(frozen=True)
class ProductDetail:
    id: int
    locations: tuple[ProductLocation, ...]
    description_size_m2: float | None
    volume_m3: float | None


@dataclass(frozen=True)
class ShopSettings:
    booking_days: int | None
    fixed_start_date: str | None
    release: str | None


@dataclass(frozen=True)
class Window:
    name: str
    start: date
    end: date

    @property
    def label(self) -> str:
        return f"{self.start.isoformat()}..{self.end.isoformat()}"


@dataclass(frozen=True)
class Windows:
    storefront: Window
    in_30d: Window
    empty_now: Window
    far: Window

    def all(self) -> tuple[Window, ...]:
        return (self.storefront, self.in_30d, self.empty_now, self.far)


def _text(value: Any) -> str | None:
    if isinstance(value, dict):
        value = value.get("no") or next((v for v in value.values() if v), None)
    if isinstance(value, str):
        return value.strip() or None
    return None


def _int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return round(value) if math.isfinite(value) else None
    if isinstance(value, str) and re.fullmatch(r"\s*-?\d+\s*", value):
        return int(value)
    return None


def html_to_text(fragment: str | None) -> str:
    if not fragment:
        return ""
    text = html.unescape(re.sub(r"<[^>]+>", " ", fragment)).replace("\xa0", " ")
    return " ".join(text.split())


def parse_size_m2(text: str | None) -> float | None:
    m = _SIZE_RE.search(text or "")
    return float(m.group(1).replace(",", ".")) if m else None


def parse_volume_m3(text: str | None) -> float | None:
    m = _VOLUME_RE.search(text or "")
    return float(m.group(1).replace(",", ".")) if m else None


def classify(name: str) -> Category:
    n = name.lower()
    if "container" in n or "kontainer" in n or "kaldt" in n:
        return "container"
    return "indoor_heated"


def parse_products(data: Any) -> list[Product]:
    if not isinstance(data, list):
        raise SourceLayoutChanged(f"products: expected a JSON list, got {type(data).__name__}")
    products: dict[int, Product] = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        pid, name = _int(item.get("id")), _text(item.get("name"))
        if pid is None or name is None or pid in products:
            continue
        products[pid] = Product(
            id=pid,
            name=name,
            slug=_text(item.get("slug")),
            subscription=item.get("subscriptionProduct") is True,
            monthly_price=_int(item.get("subscriptionMonthlyPrice")),
            monthly_price_excl_vat=_int(item.get("subscriptionMonthlyPriceExclVat")),
            custom_list_price=item.get("customListPrice"),
            display_retail_price=item.get("displayRetailPrice") is True,
            has_variants=item.get("hasVariants") is True,
        )
    if not products:
        raise SourceLayoutChanged("products: no product with an id and a name")
    return list(products.values())


def _first_time_id(times: Any) -> int | None:
    if isinstance(times, list) and times and isinstance(times[0], dict):
        return _int(times[0].get("id"))
    return None


def parse_product_detail(data: Any) -> ProductDetail:
    pid = _int(data.get("id")) if isinstance(data, dict) else None
    if pid is None:
        raise SourceLayoutChanged("product detail: expected a JSON object with an id")
    raw_locations = data.get("locations")
    if not isinstance(raw_locations, list):
        raise SourceLayoutChanged(f"product {pid}: 'locations' is not a list")
    locations = []
    for loc in raw_locations:
        loc_id = _int(loc.get("id")) if isinstance(loc, dict) else None
        if loc_id is None:
            continue
        locations.append(
            ProductLocation(
                id=loc_id,
                name=_text(loc.get("name")),
                address=_text(loc.get("address")),
                start_time_id=_first_time_id(loc.get("handoverUserTimeForPickup")),
                end_time_id=_first_time_id(loc.get("handoverUserTimeForReturn")),
            )
        )
    group = data.get("productGroup")
    description = html_to_text(_text(group.get("descriptionWeb")) if isinstance(group, dict) else None)
    return ProductDetail(
        id=pid,
        locations=tuple(locations),
        description_size_m2=parse_size_m2(description),
        volume_m3=parse_volume_m3(description),
    )


def parse_shop_settings(page: str) -> ShopSettings:
    m = _BOOKING_DAYS_RE.search(page)
    days = int(m.group(1)) if m and int(m.group(1)) > 0 else None
    m = _FIXED_START_RE.search(page)
    fixed_start = m.group(1) if m else None
    m = _RELEASE_RE.search(page)
    return ShopSettings(booking_days=days, fixed_start_date=fixed_start, release=m.group(0) if m else None)


def parse_availability(data: Any, product_ids: Sequence[int]) -> dict[int, int | None]:
    if not isinstance(data, dict):
        raise SourceLayoutChanged(f"availability: expected a JSON object, got {type(data).__name__}")
    counts: dict[int, int | None] = {}
    for pid in product_ids:
        item = data.get(str(pid))
        product = item.get("product") if isinstance(item, dict) else None
        counts[pid] = _int(product.get("productAvailability")) if isinstance(product, dict) else None
    if product_ids and all(n is None for n in counts.values()):
        raise SourceLayoutChanged(f"availability: no productAvailability for products {list(product_ids)}")
    return counts


def storefront_today(now: datetime) -> date:
    return to_oslo(now).date()


def compute_windows(
    today: date,
    booking_days: int,
    lookahead_days: int = 30,
    short_days: int = 1,
    far_start: date | None = None,
    far_days: int = 1,
) -> Windows:
    far_start = far_start or today + timedelta(days=365)
    end = today + timedelta(days=booking_days)
    soon = today + timedelta(days=lookahead_days)
    return Windows(
        storefront=Window("storefront", today, end),
        in_30d=Window("in_30d", soon, max(end, soon + timedelta(days=1))),
        empty_now=Window("empty_now_1d", today, today + timedelta(days=short_days)),
        far=Window("far", far_start, far_start + timedelta(days=far_days)),
    )


def _non_negative(n: int | None) -> int | None:
    return None if n is None else max(n, 0)


def build_listing(
    product: Product,
    detail: ProductDetail | None,
    counts: Mapping[str, int | None],
    windows: Windows,
) -> ListingObs:
    n_now = counts.get(windows.storefront.name)
    n_soon = counts.get(windows.in_30d.name)
    n_short = counts.get(windows.empty_now.name)
    n_far = counts.get(windows.far.name)
    status: Status
    if n_now is None:
        status, available, word = "unknown", None, "unknown"
    elif n_now > 0:
        status, available, word = "available", True, STOREFRONT_AVAILABLE
    else:
        status, available, word = "rented", False, STOREFRONT_SOLD_OUT
    size, size_source = parse_size_m2(product.name), "name"
    if size is None and detail is not None and detail.description_size_m2 is not None:
        size, size_source = detail.description_size_m2, "descriptionWeb"
    pre_booked = max(n_short - n_now, 0) if n_short is not None and n_now is not None else None
    raw_status = (
        f"productAvailability={n_now} ({word}) for {windows.storefront.label}; "
        f"from {windows.in_30d.start.isoformat()}: {n_soon}; "
        f"empty_now_1d({windows.empty_now.label})={n_short}"
        + (f" (={pre_booked} empty but pre-booked)" if pre_booked else "")
        + f"; far({windows.far.label})={n_far}"
    )
    promo_text = None
    extra: dict[str, Any] = {
        "empty_now_1d": n_short,
        "available_in_30d": n_soon,
        "pre_booked": pre_booked,
        "price_excl_vat": product.monthly_price_excl_vat,
        "slug": product.slug,
        "size_source": size_source if size is not None else None,
    }
    if product.custom_list_price not in (None, "", 0):
        promo_text = f"customListPrice={product.custom_list_price}"
        extra["custom_list_price"] = product.custom_list_price
    if product.display_retail_price:
        extra["display_retail_price"] = True
    return ListingObs(
        external_id=str(product.id),
        granularity="type",
        name=product.name,
        category=classify(product.name),
        size_m2=size,
        volume_m3=detail.volume_m3 if detail is not None else None,
        price_nok=product.monthly_price if product.subscription else None,
        promo_text=promo_text,
        status=status,
        available=available,
        available_count=_non_negative(n_now),
        capacity_lower_bound=_non_negative(n_far),
        raw_status=raw_status[:1000],
        extra=extra,
    )


@register("source_d")
class SourceDAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        docs = self.documents()
        products = parse_products(self.required("products"))
        details = {d.id: d for d in map(parse_product_detail, docs.get("details", []))}
        settings = parse_shop_settings(docs.get("shop_html", ""))
        windows = compute_windows(storefront_today(now), settings.booking_days or self.params.get("booking_days", 30))
        availability = self.required("availability")
        if "storefront" not in availability:
            raise SourceLayoutChanged("missing storefront availability")
        counts = {
            w.name: parse_availability(availability[w.name], [p.id for p in products])
            for w in windows.all() if w.name in availability
        }
        listings = [
            build_listing(p, details.get(p.id), {k: v[p.id] for k, v in counts.items()}, windows)
            for p in products
        ]
        snapshot = FacilitySnapshot(self.facility_key, listings, True)
        return SourceResult(self.source_key, [snapshot], list(client.fetches))
