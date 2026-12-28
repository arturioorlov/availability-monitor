"""Join a hierarchy of facility groups to individual unit cards."""

from __future__ import annotations

import json
import math
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    Category,
    FacilitySnapshot,
    ListingObs,
    SourceLayoutChanged,
    SourceResult,
)
from storagemon.http import PoliteClient
from storagemon.timeutil import to_oslo

MIN_NATIONAL_FACILITIES = 1
FIRST_MONTH_PROMO = "First month discount"
GROUP_NAMES = {
    "XS": "X-Small", "S": "Small", "M": "Medium", "L": "Large", "XL": "X-Large",
    "XXL": "XX-Large", "XXXL": "XXX-Large", "C": "Container", "KS": "King Size", "P": "Parking",
}


@dataclass
class NationalSite:
    facility_id: str
    name: str
    street_address: str | None
    zip_code: str | None
    city: str | None
    area_path: tuple[str, ...]
    groups: list[dict[str, Any]] = field(default_factory=list)
    unrecognised_rows: int = 0

    @property
    def address(self) -> str | None:
        locality = " ".join(x for x in (self.zip_code, self.city) if x)
        return ", ".join(x for x in (self.street_address, locality) if x) or None


def load_json(payload: Any) -> Any:
    if isinstance(payload, (bytes, bytearray, str)):
        try:
            return json.loads(payload)
        except ValueError as exc:
            raise SourceLayoutChanged(f"response is not JSON: {exc}") from exc
    return payload


def _text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def to_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(str(value).replace(",", ".").strip())
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def to_int(value: Any) -> int | None:
    number = to_float(value)
    return None if number is None else int(round(number))


def fmt_size(size: float | None) -> str:
    return "%g" % size if size is not None else "na"


def make_type_id(
    facility_id: str, group: str, size: float | None, heated: bool, cold: bool, direct: bool, ground: bool
) -> str:
    feats = [n for n, on in (("heated", heated), ("cold", cold), ("direct_access", direct), ("ground_floor", ground)) if on]
    return f"{facility_id}:{group}:{fmt_size(size)}m2:{'-'.join(feats) or 'nofeat'}"


def category_for(group: str, heated: bool, cold: bool, direct: bool) -> Category:
    if group == "P":
        return "parking"
    if group == "C":
        return "container"
    if heated:
        return "indoor_heated"
    if cold and direct:
        return "drive_in"
    if cold:
        return "indoor_unheated"
    return "other"


def _walk(node: dict[str, Any], path: tuple[str, ...]) -> Iterator[tuple[tuple[str, ...], dict[str, Any]]]:
    here = (*path, str(node.get("name") or ""))
    for fac in node.get("facilities") or []:
        if isinstance(fac, dict):
            yield here, fac
    for sub in node.get("subAreas") or []:
        if isinstance(sub, dict):
            yield from _walk(sub, here)


def _parse_site(fac: dict[str, Any], path: tuple[str, ...]) -> NationalSite | None:
    facility_id = _text(fac.get("facilityId"))
    if facility_id is None:
        return None
    groups: dict[str, dict[str, Any]] = {}
    unrecognised = 0
    for row in fac.get("sizes") or []:
        g = _text(row.get("groupNameShort")) if isinstance(row, dict) else None
        if g is None:
            unrecognised += 1
        elif g not in groups:
            groups[g] = {**row, "groupNameShort": g}
    return NationalSite(
        facility_id=facility_id,
        name=_text(fac.get("name")) or facility_id,
        street_address=_text(fac.get("streetAddress")),
        zip_code=_text(fac.get("zipCode")),
        city=_text(fac.get("city")),
        area_path=path,
        groups=list(groups.values()),
        unrecognised_rows=unrecognised,
    )


def parse_national_list(payload: Any, min_facilities: int = MIN_NATIONAL_FACILITIES) -> list[NationalSite]:
    tree = load_json(payload)
    if not isinstance(tree, list) or not tree or not all(isinstance(node, dict) for node in tree):
        raise SourceLayoutChanged("national list: expected a non-empty JSON array of area nodes")
    sites = [
        site
        for root in tree
        for path, fac in _walk(root, ())
        if (site := _parse_site(fac, path)) is not None
    ]
    if len(sites) < min_facilities:
        raise SourceLayoutChanged(
            f"national list looks broken: {len(sites)} facilities (expected >= {min_facilities}); "
            "refusing to emit sold-out signals"
        )
    with_groups = sum(1 for site in sites if site.groups)
    if with_groups * 2 < len(sites):
        raise SourceLayoutChanged(
            f"national list: only {with_groups} of {len(sites)} facilities have a recognised size group "
            "(sizes/groupNameShort renamed?); refusing to emit sold-out signals"
        )
    return sites


def group_available_from(row: dict[str, Any], today: date) -> date | None:
    raw = _text(row.get("dateAvailable"))
    if raw is None:
        return None
    try:
        when = date.fromisoformat(raw[:10])
    except ValueError:
        return None
    return when if when > today else None


def unit_listing(
    card: dict[str, Any], facility_id: str, group: str, available_from: date | None = None
) -> ListingObs:
    unit_no = _text(card.get("infoTitle")) or _text(card.get("identifier"))
    if unit_no is None:
        raise SourceLayoutChanged(f"unit card without infoTitle/identifier at {facility_id} group {group}")
    g = _text(card.get("shortName")) or group
    size = to_float(card.get("size"))
    volume = to_float(card.get("volume")) or None
    heated, cold, direct, ground, slanted = (
        bool(card.get(k)) for k in ("isHeated", "isCold", "hasDirectAccess", "isGroundFloor", "hasSlantedRoof")
    )
    price = to_int(card.get("price"))
    special = to_int(card.get("specialPrice"))
    first_month = bool(card.get("firstMonthDiscount"))
    group_name = _text(card.get("name")) or GROUP_NAMES.get(g, g)
    access = _text(card.get("infoAccessString"))
    return ListingObs(
        external_id=f"{facility_id}:{unit_no}",
        granularity="unit",
        name=f"{group_name} {fmt_size(size)} m2 #{unit_no}",
        category=category_for(g, heated, cold, direct),
        size_m2=size,
        volume_m3=volume,
        price_nok=price,
        promo_price_nok=special if special and special > 0 else None,
        promo_text=FIRST_MONTH_PROMO if first_month else None,
        status="available",
        available=True,
        available_count=1,
        available_from=available_from,
        raw_status=(
            f"group={g}; unit={unit_no}; price={price}; specialPrice={special}; "
            f"firstMonthDiscount={first_month}; access={access}"
        )[:1000],
        extra={
            "unit_number": unit_no,
            "identifier": _text(card.get("identifier")),
            "site_id": facility_id,
            "group": g,
            "group_name": group_name,
            "type_id": make_type_id(facility_id, g, size, heated, cold, direct, ground),
            "heated": heated,
            "cold": cold,
            "direct_access": direct,
            "ground_floor": ground,
            "slanted_roof": slanted,
            "access": access,
            "first_month_discount": first_month,
            "special_price": special,
        },
    )


def parse_unit_cards(
    payload: Any, facility_id: str, group: str, available_from: date | None = None
) -> list[ListingObs]:
    cards = load_json(payload)
    if cards is None:
        return []
    if not isinstance(cards, list):
        raise SourceLayoutChanged(f"unit cards for {facility_id} group {group}: expected a JSON array")
    listings = []
    for card in cards:
        if not isinstance(card, dict):
            raise SourceLayoutChanged(f"unit cards for {facility_id} group {group}: non-object card")
        site = _text(card.get("id"))
        if site is not None and site != facility_id:
            raise SourceLayoutChanged(f"unit card of site {site} returned for site {facility_id} group {group}")
        listings.append(unit_listing(card, facility_id, group, available_from))
    return listings


def build_facility_snapshot(
    facility_key: str,
    facility_id: str,
    site: NationalSite | None,
    units_by_group: dict[str, list[ListingObs]],
    national_facilities: int,
) -> tuple[FacilitySnapshot, list[str]]:
    warnings: list[str] = []
    if site is None:
        warnings.append(
            f"{facility_key}: site {facility_id} not in national list (fully sold out, closed or id changed)"
        )
    listings: list[ListingObs] = []
    seen: set[str] = set()
    groups_meta: dict[str, dict[str, Any]] = {}
    for row in site.groups if site else []:
        g = row["groupNameShort"]
        units = units_by_group.get(g, [])
        if not units:
            warnings.append(
                f"{facility_key}: group {g} listed in national list but 0 unit cards "
                "(rented/reserved while the national list lags, or API change)"
            )
        added = 0
        for obs in units:
            if obs.external_id in seen:
                warnings.append(f"{facility_key}: duplicate unit {obs.external_id} ignored")
                continue
            seen.add(obs.external_id)
            listings.append(obs)
            added += 1
        groups_meta[g] = {
            "name": row.get("groupName"),
            "from_price": row.get("price"),
            "discount": row.get("discount"),
            "date_available": row.get("dateAvailable"),
            "has_available_units": row.get("hasAvailableUnits"),
            "units": added,
        }
    type_counts: dict[str, int] = {}
    for obs in listings:
        type_id = obs.extra["type_id"]
        type_counts[type_id] = type_counts.get(type_id, 0) + 1
    meta = {
        "site_id": facility_id,
        "site_name": site.name if site else None,
        "address": site.address if site else None,
        "in_national_list": site is not None,
        "national_facilities": national_facilities,
        "groups": groups_meta,
        "type_counts": type_counts,
    }
    return FacilitySnapshot(facility_key=facility_key, listings=listings, complete_catalog=False, meta=meta), warnings


@register("source_c")
class SourceCAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        sites = parse_national_list(self.required("facilities"), self.params.get("min_facilities", 1))
        cards = self.required("units")
        snapshots, warnings = [], []
        for site in sites:
            groups = {}
            for row in site.groups:
                group = row["groupNameShort"]
                if group not in cards.get(site.facility_id, {}):
                    raise SourceLayoutChanged(f"missing unit cards for {site.facility_id}/{group}")
                groups[group] = parse_unit_cards(
                    cards[site.facility_id][group], site.facility_id, group,
                    group_available_from(row, to_oslo(now).date()),
                )
            snapshot, notes = build_facility_snapshot(
                site.facility_id, site.facility_id, site, groups, len(sites)
            )
            snapshots.append(snapshot)
            warnings.extend(notes)
        return SourceResult(self.source_key, snapshots, list(client.fetches), warnings)
