"""Parse individual room cards, duplicate notices and page freshness."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime

from bs4 import BeautifulSoup, Tag

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    FacilitySnapshot,
    ListingObs,
    SourceError,
    SourceLayoutChanged,
    SourceResult,
    Status,
)
from storagemon.http import PoliteClient
from storagemon.timeutil import ensure_utc_naive

PROMO_STRONG_RE = re.compile(r"gratis|rabatt|tilbud|kampanje|%", re.I)
PROMO_FROM_PRICE_RE = re.compile(r"fra\s+\d", re.I)
FROM_PRICE_NOK_RE = re.compile(r"fra\s+(\d[\d\s.\xa0]*)\s*(?:kr|,-)", re.I)
PROMO_MAX_LEN = 160
PROMO_MAX_ITEMS = 4
UAEL_UNIQID_RE = re.compile(r"uael-faq-\d+-([0-9a-f]{8})[0-9a-f]{5}")
CATEGORY = "indoor_heated"


@dataclass
class SourceEPage:
    listings: list[ListingObs]
    widget_present: bool
    empty_marker: str | None
    promo_texts: list[str]
    headline: str | None
    headline_from_price_nok: int | None
    render_ts: datetime | None
    warnings: list[str] = field(default_factory=list)


@dataclass
class Freshness:
    fresh: bool | None
    basis: str
    render_ts: datetime | None
    render_age_s: int | None


def to_float(value: str | None) -> float | None:
    if not value:
        return None
    cleaned = value.replace("\xa0", "").replace(" ", "").replace(",", ".")
    try:
        return float(cleaned)
    except ValueError:
        return None


def to_int(value: str | None) -> int | None:
    number = to_float(value)
    return int(round(number)) if number is not None else None


def map_badge(text: str) -> tuple[Status, bool | None, int | None]:
    normalised = text.strip().lower()
    if not normalised:
        return "unknown", None, None
    if normalised == "ledig":
        return "available", True, 1
    if normalised == "utleid":
        return "rented", False, 0
    return "unknown", False, 0


def _text(el: Tag | None) -> str:
    return el.get_text(" ", strip=True) if el is not None else ""


def parse_promos(soup: BeautifulSoup) -> tuple[list[str], str | None, int | None]:
    promos: list[str] = []
    for el in soup.select(".elementor-widget-text-editor p, h1"):
        text = _text(el)
        if not text or len(text) >= PROMO_MAX_LEN or text in promos:
            continue
        is_heading = el.name == "h1"
        if PROMO_STRONG_RE.search(text) or (not is_heading and PROMO_FROM_PRICE_RE.search(text)):
            promos.append(text)
            if len(promos) >= PROMO_MAX_ITEMS:
                break
    headline = _text(soup.find("h1")) or None
    from_price = None
    if headline:
        match = FROM_PRICE_NOK_RE.search(headline)
        if match:
            from_price = to_int(match.group(1).rstrip("."))
    return promos, headline, from_price


def parse_card(card: Tag, promo_text: str | None) -> tuple[ListingObs | None, list[str]]:
    warnings: list[str] = []
    bod_id = (card.get("data-bod-id") or "").strip()
    nr = (card.get("data-bodnummer") or "").strip()
    if not bod_id:
        return None, [f"room card without data-bod-id skipped (bodnummer={nr or '?'})"]
    badge_el = card.select_one(".source_e-bod-status-merke")
    badge = _text(badge_el)
    if badge_el is None:
        warnings.append(f"bod-{bod_id}: status badge missing")
    status, available, available_count = map_badge(badge)
    size_raw, price_raw = card.get("data-storrelse"), card.get("data-pris")
    size_m2, price_nok = to_float(size_raw), to_int(price_raw)
    if size_m2 is None:
        warnings.append(f"bod-{bod_id}: size not parsed from {size_raw!r}")
    if price_nok is None:
        warnings.append(f"bod-{bod_id}: price not parsed from {price_raw!r}")
    title = _text(card.select_one(".source_e-bod-tittel"))
    obs = ListingObs(
        external_id=f"bod-{bod_id}",
        granularity="unit",
        name=title or (f"Lagerrom #{nr}" if nr else f"Lagerrom bod-{bod_id}"),
        category=CATEGORY,
        size_m2=size_m2,
        price_nok=price_nok,
        promo_text=promo_text,
        status=status,
        available=available,
        available_count=available_count,
        raw_status=f"{badge or '?'} (room #{nr or '?'}, listed on front page)",
        extra={"bod_id": bod_id, "bodnummer": nr or None},
    )
    return obs, warnings


def parse_page(html: str) -> SourceEPage:
    soup = BeautifulSoup(html, "html.parser")
    empty_el = soup.select_one(".source_e-ingen-boder")
    widget_present = bool(
        soup.select_one("#source_e-booking-wrapper") or soup.select_one(".source_e-boder-grid") or empty_el is not None
    )
    promos, headline, from_price = parse_promos(soup)
    promo_text = " | ".join(promos) or None
    listings: list[ListingObs] = []
    warnings: list[str] = []
    seen: set[str] = set()
    for card in soup.select(".source_e-bod-kort"):
        obs, card_warnings = parse_card(card, promo_text)
        warnings.extend(card_warnings)
        if obs is None:
            continue
        if obs.external_id in seen:
            warnings.append(f"duplicate room card {obs.external_id} ignored")
            continue
        seen.add(obs.external_id)
        listings.append(obs)
    uniqid = UAEL_UNIQID_RE.search(html)
    render_ts = (
        datetime.fromtimestamp(int(uniqid.group(1), 16), UTC).replace(tzinfo=None) if uniqid else None
    )
    return SourceEPage(
        listings=listings,
        widget_present=widget_present,
        empty_marker=(_text(empty_el) or "(empty)") if empty_el is not None else None,
        promo_texts=promos,
        headline=headline,
        headline_from_price_nok=from_price,
        render_ts=render_ts,
        warnings=warnings,
    )


def assess_freshness(page: SourceEPage, now: datetime, max_render_age_s: int) -> Freshness:
    now = ensure_utc_naive(now)
    age = int((now - page.render_ts).total_seconds()) if page.render_ts is not None else None
    if age is not None:
        fresh, basis = age <= max_render_age_s, "render_age"
    else:
        fresh, basis = None, "unknown"
    return Freshness(fresh=fresh, basis=basis, render_ts=page.render_ts, render_age_s=age)


def parse_rest_page(body: bytes | str) -> tuple[str, str | None]:
    try:
        data = json.loads(body)
        rendered = data["content"]["rendered"]
    except (ValueError, KeyError, TypeError) as exc:
        raise SourceLayoutChanged(f"Page: unexpected JSON ({type(exc).__name__}: {exc})") from None
    if not isinstance(rendered, str):
        raise SourceLayoutChanged("Page: content.rendered is not a string")
    modified = data.get("modified")
    return rendered, modified if isinstance(modified, str) else None


def check_usable(page: SourceEPage, freshness: Freshness, label: str) -> None:
    if not page.widget_present:
        raise SourceLayoutChanged(f"{label}: booking widget (#source_e-booking-wrapper/.source_e-boder-grid/.source_e-ingen-boder) not found")
    if freshness.fresh is False:
        detail = f"render age {freshness.render_age_s}s"
        raise SourceError(f"{label}: stale cached copy ({detail})")
    if not page.listings and page.empty_marker is None:
        raise SourceLayoutChanged(f"{label}: no parsable room cards and no .source_e-ingen-boder empty-state marker")


def listing_signature(listings: list[ListingObs]) -> list[tuple[str, int | None]]:
    return sorted((obs.external_id, obs.price_nok) for obs in listings)


@register("source_e")
class SourceEAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        docs = self.documents()
        if "rest" in docs and "html" not in docs:
            html, _ = parse_rest_page(docs["rest"])
        else:
            html = self.html(client)
        page = parse_page(html)
        freshness = assess_freshness(page, now, self.params.get("max_render_age_s", 86400))
        check_usable(page, freshness, self.source_key)
        meta = {"headline": page.headline, "from_price": page.headline_from_price_nok,
                "empty_marker": page.empty_marker, "render_age_s": freshness.render_age_s}
        snapshot = FacilitySnapshot(self.facility_key, page.listings, False, meta)
        return SourceResult(self.source_key, [snapshot], list(client.fetches), page.warnings)
