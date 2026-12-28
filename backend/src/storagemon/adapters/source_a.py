"""Combine public unit types, campaign prices and upcoming availability."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, NamedTuple

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    FacilitySnapshot,
    ListingObs,
    SourceLayoutChanged,
    SourceResult,
    Status,
)
from storagemon.http import PoliteClient

CATEGORY = "indoor_heated"
RAW_STATUS_MAX = 1000
STRIKE_THROUGH_TEXT = "price_before > price (strike-through)"

_SQM_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*m²")
_UI_SQM_RE = re.compile(r"(\d+(?:\.\d+)?)\s*m²")
_VOLUME_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*m³")
_PRICE_TEXT_RE = re.compile(r"\d[\d\s.,]*")

_STATUS_TEXT: dict[str, str] = {
    "available": "Ledig nå",
    "waitlist": "Utleid – venteliste (whole UI category sold out)",
    "rented": "utleid (UI category has other free types)",
    "unknown": "availability missing",
}


@dataclass
class Extras:
    upcoming: dict[str, dict[str, Any]] | None = None
    campaign: dict[str, Any] | None = None
    campaign_fetched: bool = False
    reservations: dict[str, Any] | None = None


class _TypeRow(NamedTuple):
    ut: dict[str, Any]
    title: str
    count: int | None
    total: int | None
    ui_category: str


def text(value: Any) -> str:
    if isinstance(value, dict):
        return str(value.get("no") or value.get("en") or next(iter(value.values()), "") or "")
    return value if isinstance(value, str) else ""


def _number(pattern: re.Pattern[str], value: str) -> float | None:
    m = pattern.search(value or "")
    return float(m.group(1).replace(",", ".")) if m else None


def parse_size_m2(title: str) -> float | None:
    return _number(_SQM_RE, title)


def parse_volume_m3(subtitle: str) -> float | None:
    return _number(_VOLUME_RE, subtitle)


def categorize_by_title(title: str) -> str:
    t = (title or "").lower()
    for prefix, category in (("ekstra", "xlarge"), ("stor", "large"), ("medium", "medium"), ("liten", "small")):
        if t.startswith(prefix):
            return category
    sqm = _number(_UI_SQM_RE, title) or 0
    if sqm <= 3:
        return "small"
    if sqm <= 6:
        return "medium"
    if sqm <= 10:
        return "large"
    return "xlarge"


def as_price(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        m = _PRICE_TEXT_RE.search(value)
        if m:
            try:
                return float(re.sub(r"[\s.]", "", m.group(0)).replace(",", "."))
            except ValueError:
                return None
    return None


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _nok(value: float | None) -> int | None:
    return None if value is None else int(round(value))


def _iso_date(value: Any) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def campaign_price(
    price: float | None, campaign: dict[str, Any] | None, ui_category: str
) -> tuple[int | None, str | None]:
    if not campaign or not campaign.get("promoCode") or price is None:
        return None, None
    if ui_category not in (campaign.get("categories") or []):
        return None, None
    promo_text = campaign.get("bannerText") or f"Kampanje {campaign.get('promoCode')}"
    amount = campaign.get("discountAmount")
    if not isinstance(amount, (int, float)) or isinstance(amount, bool) or not amount:
        return None, promo_text
    if campaign.get("discountType") == "fixed":
        promo = max(0.0, price - amount)
    else:
        promo = price * (1 - amount / 100)
    if campaign.get("discountMonths"):
        promo_text += f" (rabatt {campaign['discountMonths']} mnd)"
    if campaign.get("validTo"):
        promo_text += f" (gyldig til {str(campaign['validTo'])[:10]})"
    return _nok(promo), promo_text


def parse_settings(data: Any) -> list[dict[str, Any]]:
    if not isinstance(data, dict) or not isinstance(data.get("sites"), list):
        raise SourceLayoutChanged("settings: no sites[] list")
    sites = [s for s in data["sites"] if isinstance(s, dict) and s.get("id")]
    if not sites:
        raise SourceLayoutChanged("settings: sites[] has no site objects")
    return sites


def parse_upcoming(data: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(data, dict) or not all(isinstance(v, dict) for v in data.values()):
        raise SourceLayoutChanged("upcoming-availability: expected an object of unit type objects")
    return data


def parse_campaign(data: Any) -> dict[str, Any] | None:
    if not isinstance(data, dict) or "campaign" not in data:
        raise SourceLayoutChanged("campaign: expected {'campaign': ...}")
    campaign = data["campaign"]
    if campaign is not None and not isinstance(campaign, dict):
        raise SourceLayoutChanged("campaign: campaign is neither null nor an object")
    return campaign


def parse_reservations(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict) or not isinstance(data.get("enabled"), bool):
        raise SourceLayoutChanged("reservations: expected {'enabled': bool, ...}")
    ids = data.get("reservedUnitIds")
    prices = data.get("prices")
    return {
        "enabled": data["enabled"],
        "flexDays": data.get("flexDays"),
        "reservedUnitIds": [i for i in ids if isinstance(i, str)] if isinstance(ids, list) else [],
        "prices": prices if isinstance(prices, dict) else {},
    }


_UPCOMING_KEYS = ("upcoming_available_from", "upcoming_count", "upcoming_reserved_count", "upcoming_units")


def _upcoming_extra(
    up: dict[str, Any] | None, reservations: dict[str, Any] | None
) -> tuple[dict[str, Any], str | None]:
    if not up:
        return dict.fromkeys(_UPCOMING_KEYS), None
    reserved_ids = set(reservations["reservedUnitIds"]) if reservations is not None else set()
    prices = reservations["prices"] if reservations is not None else {}
    units = []
    for u in up.get("units") or []:
        if not isinstance(u, dict):
            continue
        uid = u.get("unitId")
        units.append({
            "unit_id": uid,
            "unit_name": u.get("name"),
            "available_from": u.get("availableFrom"),
            "pre_reserved": (uid in reserved_ids) if reservations is not None else None,
            "unit_price_nok_month": _nok(as_price(prices.get(uid))) if reservations is not None else None,
        })
    count = _int(up.get("count"))
    extra = {
        "upcoming_available_from": up.get("availableFrom"),
        "upcoming_count": len(units) if count is None else count,
        "upcoming_reserved_count": sum(1 for u in units if u["pre_reserved"]) if reservations is not None else None,
        "upcoming_units": units,
    }
    dates = ", ".join(
        f"{u['unit_name']}:{u['available_from']}" + (" RESERVERT" if u["pre_reserved"] else "") for u in units
    )
    return extra, f"upcoming {extra['upcoming_count']} unit(s) from {up.get('availableFrom')} [{dates}]"


def build_facility_snapshot(
    site: dict[str, Any],
    facility_key: str,
    extras: Extras | None = None,
) -> tuple[FacilitySnapshot, list[str]]:
    extras = extras or Extras()
    warnings: list[str] = []
    unit_types = site.get("unitTypes")
    if not isinstance(unit_types, list):
        raise SourceLayoutChanged(f"site {site.get('code')}: no unitTypes[] list")
    groups = {g.get("id"): g for g in site.get("unitTypeGroups") or [] if isinstance(g, dict)}
    site_availability = site.get("availability") if isinstance(site.get("availability"), dict) else {}
    rows = []
    for ut in unit_types:
        if not isinstance(ut, dict) or not ut.get("id"):
            warnings.append(f"site {site.get('code')}: unit type without id skipped")
        else:
            rows.append(ut)
    if not rows:
        raise SourceLayoutChanged(f"site {site.get('code')}: no unit types recognised")
    prepared: list[_TypeRow] = []
    for ut in rows:
        title = text(ut.get("title"))
        availability = ut.get("availability") or site_availability.get(ut["id"]) or {}
        if not isinstance(availability, dict):
            availability = {}
        prepared.append(_TypeRow(ut, title, _int(availability.get("available")),
                                 _int(availability.get("total")), categorize_by_title(title)))
    if all(row.count is None for row in prepared):
        raise SourceLayoutChanged(f"site {site.get('code')}: no unit type exposes availability")

    sold_out_categories = {
        row.ui_category for row in prepared
        if all(other.count == 0 for other in prepared if other.ui_category == row.ui_category)
    }
    listings: list[ListingObs] = []
    for ut, title, count, total, ui_category in prepared:
        status: Status
        if count is None:
            status = "unknown"
            warnings.append(f"unit type {ut['id']} ({title}): availability missing")
        elif count > 0:
            status = "available"
        elif ui_category in sold_out_categories:
            status = "waitlist"
        else:
            status = "rented"
        price = as_price(ut.get("price_dynamic")) or as_price(ut.get("price_display")) or as_price(ut.get("price"))
        before = as_price(ut.get("price_before"))
        list_price, promo_price, promo_text = price, None, None
        if before is not None and price is not None and before > price:
            list_price, promo_price, promo_text = before, _nok(price), STRIKE_THROUGH_TEXT
        c_price, c_text = campaign_price(list_price, extras.campaign, ui_category)
        if c_text:
            promo_price = c_price if c_price is not None else promo_price
            promo_text = c_text if promo_text is None else f"{promo_text}; {c_text}"
        group = groups.get(ut.get("groupId")) or {}
        extra: dict[str, Any] = {
            "code": ut.get("code"),
            "group": group.get("code"),
            "ui_category": ui_category,
        }
        charges = ut.get("charges")
        movein = next(
            (c for c in charges if isinstance(c, dict) and c.get("type") == "movein"), None
        ) if isinstance(charges, list) else None
        if movein is not None:
            extra["setup_fee_nok"] = movein.get("amount")
        status_parts = [f"available={count}/total={total}", _STATUS_TEXT[status]]
        available_from = None
        if extras.upcoming is not None:
            up = extras.upcoming.get(ut["id"])
            up_extra, up_text = _upcoming_extra(up, extras.reservations)
            extra.update(up_extra)
            if up_text:
                status_parts.append(up_text)
            available_from = _iso_date(up.get("availableFrom")) if up else None
        listings.append(
            ListingObs(
                external_id=ut["id"],
                granularity="type",
                name=title or str(ut.get("code") or ut["id"]),
                category=CATEGORY,
                size_m2=parse_size_m2(title),
                volume_m3=parse_volume_m3(text(ut.get("subtitle"))),
                price_nok=_nok(list_price),
                promo_price_nok=promo_price,
                promo_text=promo_text,
                status=status,
                available=None if count is None else count > 0,
                available_count=count,
                total_count=total,
                available_from=available_from,
                raw_status="; ".join(status_parts)[:RAW_STATUS_MAX],
                extra=extra,
            )
        )
    listings.sort(key=lambda o: (o.size_m2 if o.size_m2 is not None else 1e9, o.name, o.external_id))
    meta: dict[str, Any] = {
        "site_id": site.get("id"),
        "site_code": site.get("code"),
        "site_title": text(site.get("title")),
        "units_total": sum(o.total_count or 0 for o in listings),
        "units_available": sum(o.available_count or 0 for o in listings),
    }
    if extras.campaign_fetched:
        meta["campaign"] = extras.campaign
    snapshot = FacilitySnapshot(facility_key=facility_key, listings=listings, complete_catalog=True, meta=meta)
    return snapshot, warnings


def parse_source(
    tenant_settings: Any,
    site_facilities: dict[str, str],
    extras: Extras | None = None,
) -> tuple[list[FacilitySnapshot], list[str]]:
    extras = extras or Extras()
    sites = parse_settings(tenant_settings)
    snapshots: list[FacilitySnapshot] = []
    warnings: list[str] = []
    for site in sites:
        facility_key = site_facilities.get(str(site.get("code"))) or site_facilities.get(str(site["id"]))
        if not facility_key:
            warnings.append(f"unmapped site {site.get('code')} ({site['id']}) ignored")
            continue
        snapshot, site_warnings = build_facility_snapshot(site, facility_key, extras)
        snapshots.append(snapshot)
        warnings.extend(site_warnings)
    if not snapshots:
        seen = ", ".join(f"{s.get('code')} ({s['id']})" for s in sites)
        raise SourceLayoutChanged(f"no mapped site in settings; sites seen: {seen}")
    missing = sorted(set(site_facilities.values()) - {s.facility_key for s in snapshots})
    if missing:
        warnings.append(f"mapped facilities not in settings: {', '.join(missing)}")
    return snapshots, warnings


@register("source_a")
class SourceAAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        docs = self.documents()
        extras = Extras()
        if "upcoming" in docs:
            extras.upcoming = parse_upcoming(docs["upcoming"])
        if "campaign" in docs:
            extras.campaign = parse_campaign(docs["campaign"])
            extras.campaign_fetched = True
        if "reservations" in docs:
            extras.reservations = parse_reservations(docs["reservations"])
        settings = self.required("settings")
        sites = parse_settings(settings)
        mapping = self.params.get("site_facilities") or {str(s["id"]): str(s["id"]) for s in sites}
        facilities, warnings = parse_source(settings, mapping, extras)
        return SourceResult(self.source_key, facilities, list(client.fetches), warnings)
