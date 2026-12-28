"""Extract dimensions, promotions and move-in dates from supplied listing cards."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal

from bs4 import BeautifulSoup, Tag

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

_CONTAINER_RE = re.compile(r"""id\s*=\s*["']listing-spaces-available["']""")
_NUMBER_RE = re.compile(r"\d[\d \xa0]*(?:[.,]\d+)?")
_DATE_RE = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{4})")
_MOVE_IN_RE = re.compile(r"""var\s+moveInDate\s*=\s*["']([^"']*)["']""")
_DIMENSION_RE = re.compile(
    r"(bredde?|djup|dybde|lengde|längd|höjd|høyde|hoyde)\s*:\s*(\d+(?:[.,]\d+)?)\s*m", re.IGNORECASE
)
CardMode = Literal["book", "reserve", "none"]


@dataclass(frozen=True)
class SourceFCard:
    size_text: str | None
    size_m2: float | None
    list_price: int | None
    promo_price: int | None
    promo_text: str | None
    dimensions: str | None
    properties: tuple[str, ...]
    facility_label: str | None
    maps_href: str | None
    unit_code: str | None
    space_id: str | None
    campaign_id: str | None
    mode: CardMode
    available_from_text: str | None


@dataclass(frozen=True)
class SearchResultPage:
    cards: list[SourceFCard]
    empty_search: bool
    move_in_date: str | None


def parse_number(text: str | None) -> float | None:
    if not text:
        return None
    match = _NUMBER_RE.search(text)
    if not match:
        return None
    return float(re.sub(r"[ \xa0]", "", match.group(0)).replace(",", "."))


def parse_date(text: str | None) -> date | None:
    match = _DATE_RE.search(text or "")
    if not match:
        return None
    day, month, year = (int(g) for g in match.groups())
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _text(el: Tag | None) -> str | None:
    if el is None:
        return None
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() or None


def _int(value: float | None) -> int | None:
    return None if value is None else int(round(value))


def is_searchresult(html: str) -> bool:
    return bool(_CONTAINER_RE.search(html))


def _parse_card(card: Tag) -> SourceFCard:
    price_el = card.select_one("#listing-space-price")
    list_price = promo_price = None
    if price_el is not None:
        strike = price_el.find("span")
        if strike is not None:
            list_price = parse_number(strike.get_text(" "))
            own_text = " ".join(s for s in price_el.find_all(string=True, recursive=False) if s.strip())
            promo_price = parse_number(own_text)
        else:
            list_price = parse_number(price_el.get_text(" "))
    size_text = _text(card.select_one("#listing-space-size"))
    gps = card.select_one("#listing-space-gps a")
    image = card.select_one("a.headerImage")
    book = card.select_one("button.listing-space-button-book")
    reserve = card.select_one("button.listing-space-button-reserve")
    button = book or reserve
    available_from_text = None
    if reserve is not None:
        available_from_text = reserve.get("data-availablefrom") or _text(card.select_one(".listing-space-available-from"))
    mode: CardMode = "book" if book is not None else ("reserve" if reserve is not None else "none")
    return SourceFCard(
        size_text=size_text,
        size_m2=parse_number(size_text),
        list_price=_int(list_price),
        promo_price=_int(promo_price),
        promo_text=_text(card.select_one("#listing-space-campaign-header")),
        dimensions=_text(card.select_one("#listing-space-dimension")),
        properties=tuple(p for p in (_text(li) for li in card.select("#listing-space-properties li")) if p),
        facility_label=_text(gps),
        maps_href=gps.get("href") if gps is not None else None,
        unit_code=image.get("data-elementor-lightbox-title") if image is not None else None,
        space_id=button.get("data-spaceid") if button is not None else None,
        campaign_id=(button.get("data-campaignid") or None) if button is not None else None,
        mode=mode,
        available_from_text=(available_from_text or "").strip() or None,
    )


def parse_searchresult(html: str) -> SearchResultPage:
    soup = BeautifulSoup(html, "html.parser")
    container = soup.select_one("#listing-spaces-available")
    if container is None:
        raise SourceLayoutChanged("source_f searchresult has no #listing-spaces-available container")
    cards = [
        _parse_card(card)
        for card in container.select("div.listing-space")
        if "listing-space-info" not in (card.get("class") or [])
    ]
    move_in = _MOVE_IN_RE.search(html)
    return SearchResultPage(
        cards=cards,
        empty_search=container.select_one("#emptySearch") is not None,
        move_in_date=move_in.group(1) if move_in else None,
    )


def card_belongs_to_facility(card: SourceFCard, labels: list[str], maps_hrefs: list[str]) -> bool:
    if card.facility_label is None:
        return True
    label = card.facility_label.casefold()
    if any(expected.casefold() in label for expected in labels):
        return True
    return card.maps_href is not None and card.maps_href in maps_hrefs


def categorize(properties: tuple[str, ...] | list[str], dimensions: str | None, default: Category) -> Category:
    props = " ".join(properties).casefold()
    dims = (dimensions or "").casefold()
    if "container" in props:
        return "container"
    if "temperert" in props.replace("utemperert", ""):
        return "indoor_heated"
    if "utemperert" in props or "uisolert" in props:
        return "indoor_unheated"
    if "drive-in" in dims or any(word in props for word in ("drive", "garasje", "kjøreport")):
        return "drive_in"
    if "parkering" in props:
        return "parking"
    return default


def parse_dimensions(text: str | None) -> tuple[float, ...] | None:
    values = tuple(float(v.replace(",", ".")) for _, v in _DIMENSION_RE.findall(text or ""))
    return values if len(values) == 3 else None


def volume_m3(card: SourceFCard) -> float | None:
    for prop in card.properties:
        if "kubikk" in prop.casefold() or "m³" in prop:
            return parse_number(prop)
    dims = parse_dimensions(card.dimensions)
    if dims is None:
        return None
    return round(dims[0] * dims[1] * dims[2], 1)


def _fmt(value: float) -> str:
    return f"{value:g}"


def _is_locker(card: SourceFCard) -> bool:
    return any("locker" in p.casefold() for p in card.properties)


def base_external_id(card: SourceFCard, category: Category) -> str:
    size = _fmt(card.size_m2) if card.size_m2 is not None else "unknown"
    return f"{size}m2-{category}" + ("-locker" if _is_locker(card) else "")


def external_ids(
    cards: list[SourceFCard], categories: list[Category], warnings: list[str] | None = None
) -> list[str]:
    ids: list[str] = []
    for card, category in zip(cards, categories):
        base = base_external_id(card, category)
        dims = parse_dimensions(card.dimensions)
        ids.append(f"{base}-{'x'.join(_fmt(v) for v in dims)}" if dims else base)
    seen: dict[str, int] = {}
    out: list[str] = []
    for value in ids:
        seen[value] = seen.get(value, 0) + 1
        out.append(value if seen[value] == 1 else f"{value}-{seen[value]}")
    collided = sorted(value for value, n in seen.items() if n > 1)
    if collided and warnings is not None:
        warnings.append(f"source_f cards with identical size/category/dimensions got ordinal ids: {collided}")
    return out


def _listing_name(card: SourceFCard) -> str:
    props = [p for p in card.properties if "kubikk" not in p.casefold() and "m³" not in p]
    return " · ".join(part for part in [card.size_text or "?", ", ".join(props)] if part)


def card_to_listing(card: SourceFCard, external_id: str, category: Category, today: date) -> ListingObs:
    available_from = parse_date(card.available_from_text)
    extra: dict[str, Any] = {
        "representative_unit_code": card.unit_code,
        "space_id": card.space_id,
        "campaign_id": card.campaign_id,
        "facility_label": card.facility_label,
        "dimensions": card.dimensions,
        "properties": list(card.properties),
    }
    raw = [card.mode]
    status: Status
    available: bool | None
    if card.mode == "book":
        status, available = "available", True
    elif card.mode == "reserve":
        status, available = "reserve_from", False
        raw.append(f"from={card.available_from_text}")
        extra["available_from_text"] = card.available_from_text
        extra["available_from_in_past"] = available_from < today if available_from else None
    else:
        status, available = "unknown", None
    raw.append(f"unit={card.unit_code}")
    return ListingObs(
        external_id=external_id,
        granularity="type",
        name=_listing_name(card),
        category=category,
        size_m2=card.size_m2,
        volume_m3=volume_m3(card),
        price_nok=card.list_price,
        promo_price_nok=card.promo_price,
        promo_text=card.promo_text,
        status=status,
        available=available,
        available_from=available_from,
        raw_status=";".join(raw),
        extra=extra,
    )


def cards_to_listings(
    cards: list[SourceFCard], default_category: Category, today: date, warnings: list[str] | None = None
) -> list[ListingObs]:
    categories = [categorize(c.properties, c.dimensions, default_category) for c in cards]
    ids = external_ids(cards, categories, warnings)
    return [card_to_listing(c, i, cat, today) for c, i, cat in zip(cards, ids, categories)]


@register("source_f")
class SourceFAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        page = parse_searchresult(self.required("html"))
        if not page.cards and not page.empty_search:
            raise SourceLayoutChanged("no listing cards or explicit empty result")
        warnings = []
        listings = cards_to_listings(
            page.cards, self.params.get("category", "other"), to_oslo(now).date(), warnings
        )
        snapshot = FacilitySnapshot(self.facility_key, listings, False)
        return SourceResult(self.source_key, [snapshot], list(client.fetches), warnings)
