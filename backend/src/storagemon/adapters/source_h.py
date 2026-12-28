"""Read catalogue options and detect changes without submitting forms."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from bs4 import BeautifulSoup

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    FacilitySnapshot,
    ListingObs,
    SourceLayoutChanged,
    SourceResult,
)
from storagemon.http import PoliteClient

FACILITY_KEY = "example"
SIZE_FIELD = "size"
AGREEMENT_FIELD = "agreement"
CONTAINER_FIELD = "container"
STORAGE_CONTAINER_GROUP = "optgroup-storage"

WATCH_RE = re.compile(
    r"(kr\.?\s?\d[\d .,]*\d|kr\.?\s?\d|\b\d[\d .]*\s?,-|\bnok\b|\bpris\w*|utsolgt\w*|\bledig\w*|\bfullt\b"
    r"|\bfullbooket\b|opptatt\w*|venteliste\w*|tilgjengelig\w*|utleid\w*|\bsold out\b|\bavailable\b"
    r"|\bwaiting list\b|\btilbud\w*|\brabatt\w*|kampanje\w*)",
    re.IGNORECASE,
)
BASELINE_WATCH = frozenset()
HEADLINE_RE = re.compile(r"Storage[^.]*\.", re.I)
PROMO_TERM_RE = re.compile(r"\d+\s?%")
M2_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*m(?:2|²)", re.IGNORECASE)
M3_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*m(?:3|³)", re.IGNORECASE)

STORAGE_RAW_STATUS = "listed in static order form ({source}); no availability or price exposed"
CONTAINER_RAW_STATUS = "listed in container catalogue without an availability signal"
SOURCE_LABELS = {"html_select": "HTML select", "cf7_schema": "schema enum"}


@dataclass
class SelectOption:
    value: str
    disabled: bool = False


@dataclass
class OrderPage:
    size_options: list[SelectOption] | None
    agreement_types: list[str] = field(default_factory=list)
    headline: str | None = None
    watch_hits: list[str] = field(default_factory=list)


def parse_select(soup: BeautifulSoup, name: str) -> list[SelectOption] | None:
    select = soup.find("select", attrs={"name": name})
    if select is None:
        return None
    return [
        SelectOption(str(o.get("value", o.get_text(strip=True))), o.has_attr("disabled"))
        for o in select.find_all("option")
    ]


def parse_order_page(html: bytes | str) -> OrderPage:
    soup = BeautifulSoup(html, "html.parser")
    options = parse_select(soup, SIZE_FIELD)
    radios = [
        str(tag.get("value"))
        for tag in soup.find_all("input", attrs={"name": AGREEMENT_FIELD})
        if tag.get("value") is not None
    ]
    headline = HEADLINE_RE.search(soup.get_text(" ", strip=True))
    for tag in soup(["script", "style", "noscript", "option"]):
        tag.decompose()
    visible = soup.get_text(" ", strip=True)
    hits = {m.group(0).strip().lower() for m in WATCH_RE.finditer(visible)} - BASELINE_WATCH
    return OrderPage(
        size_options=options,
        agreement_types=radios,
        headline=headline.group(0) if headline else None,
        watch_hits=sorted(hits),
    )


def parse_container_page(html: bytes | str) -> list[SelectOption] | None:
    return parse_select(BeautifulSoup(html, "html.parser"), CONTAINER_FIELD)


def parse_cf7_enum(schema: Any, field_name: str) -> list[str] | None:
    if not isinstance(schema, dict):
        return None
    for rule in schema.get("rules") or []:
        if isinstance(rule, dict) and rule.get("rule") == "enum" and rule.get("field") == field_name:
            return [str(v) for v in rule.get("accept") or []]
    return None


def parse_page_modified(page_meta: Any) -> str | None:
    value = page_meta.get("modified_gmt") if isinstance(page_meta, dict) else None
    return value if isinstance(value, str) else None


def parse_m2(label: str) -> float | None:
    m = M2_RE.search(label)
    return float(m.group(1).replace(",", ".")) if m else None


def parse_storage_containers(options: list[SelectOption]) -> list[tuple[float, SelectOption]]:
    out: list[tuple[float, SelectOption]] = []
    in_group = False
    for option in options:
        value = option.value.strip().lower()
        if value.startswith("optgroup-"):
            in_group = value == STORAGE_CONTAINER_GROUP
            continue
        if value == "endoptgroup":
            in_group = False
            continue
        if in_group:
            m = M3_RE.search(option.value)
            if m:
                out.append((float(m.group(1).replace(",", ".")), option))
    return out


def number_label(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


def slugify(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")[:200] or "option"


def catalogue_fingerprint(sizes: list[str], containers: list[str], agreement: list[str], headline: str | None) -> str:
    catalogue = {"sizes": sizes, "containers": containers, "agreement": agreement, "headline": headline}
    return hashlib.sha256(json.dumps(catalogue, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _baseline_warning(label: str, current: list[float], baseline: list[float]) -> str | None:
    cur, base = sorted(set(current)), sorted({float(x) for x in baseline})
    if not cur or not base or cur == base:
        return None
    removed = [number_label(x) for x in sorted(set(base) - set(cur))]
    added = [number_label(x) for x in sorted(set(cur) - set(base))]
    return (
        f"CATALOGUE CHANGED vs configured baseline ({label}): removed={removed} added={added} - "
        "removed may mean sold out OR discontinued, confirm manually"
    )


def build_snapshot(
    order: OrderPage,
    schema: Any,
    container_options: list[SelectOption] | None,
    modified_gmt: str | None,
    params: dict[str, Any],
) -> tuple[FacilitySnapshot, list[str]]:
    warnings: list[str] = []
    schema_sizes = parse_cf7_enum(schema, SIZE_FIELD) or []
    html_options = order.size_options or []
    html_sizes = [o.value for o in html_options]
    if order.size_options is None:
        warnings.append("size <select> not found on order page - site changed, review manually")
    if html_sizes and schema_sizes and html_sizes != schema_sizes:
        warnings.append(f"HTML sizes {html_sizes} != schema sizes {schema_sizes}")
    disabled = {o.value for o in html_options if o.disabled}
    if disabled:
        warnings.append(f"disabled size options found (new availability signal?): {sorted(disabled)}")
    if html_sizes:
        sizes, sizes_source = html_sizes, "html_select"
    elif schema_sizes:
        sizes, sizes_source = schema_sizes, "cf7_schema"
    else:
        raise SourceLayoutChanged("no storage sizes in the order form (HTML select and CF7 schema) - review manually")
    agreement = parse_cf7_enum(schema, AGREEMENT_FIELD) or order.agreement_types
    promo_terms = [a for a in agreement if PROMO_TERM_RE.search(a)]
    promo_text = "; ".join(promo_terms) if promo_terms else None
    if order.watch_hits:
        warnings.append(f"NEW price/availability words on order page: {order.watch_hits} - review manually")
    listings: list[ListingObs] = []
    seen: set[str] = set()
    size_values: list[float] = []
    for label in sizes:
        m2 = parse_m2(label)
        external_id = f"lagerbod-{number_label(m2)}m2" if m2 is not None else f"lagerbod-{slugify(label)}"
        if external_id in seen:
            warnings.append(f"duplicate size option {label!r} ignored")
            continue
        seen.add(external_id)
        if m2 is not None:
            size_values.append(m2)
        option_disabled = label in disabled
        raw_status = STORAGE_RAW_STATUS.format(source=SOURCE_LABELS[sizes_source])
        listings.append(
            ListingObs(
                external_id=external_id,
                granularity="type",
                name=label,
                category="indoor_heated",
                size_m2=m2,
                promo_text=promo_text,
                status="listed",
                available=None,
                raw_status=raw_status + ("; option disabled in form" if option_disabled else ""),
                extra={"catalogue_source": sizes_source, "option_disabled": option_disabled},
            )
        )
    container_values: list[str] = []
    container_volumes: list[float] = []
    if params.get("include_containers", True):
        if container_options is None:
            raise SourceLayoutChanged(f"<select name={CONTAINER_FIELD}> not found on container page - review manually")
        container_values = [o.value for o in container_options]
        c_disabled = [o.value for o in container_options if o.disabled]
        if c_disabled:
            warnings.append(f"disabled container options found (new availability signal?): {c_disabled}")
        storage_containers = parse_storage_containers(container_options)
        if not storage_containers:
            raise SourceLayoutChanged(
                f"0 Lagercontainer sizes parsed from <select name={CONTAINER_FIELD}> on container page "
                "(optgroup renamed?) - review manually or set include_containers: false"
            )
        for m3, option in storage_containers:
            external_id = f"lagercontainer-{number_label(m3)}m3"
            if external_id in seen:
                warnings.append(f"duplicate container option {option.value!r} ignored")
                continue
            seen.add(external_id)
            container_volumes.append(m3)
            listings.append(
                ListingObs(
                    external_id=external_id,
                    granularity="type",
                    name=f"Lagercontainer {number_label(m3)} m3",
                    category="container",
                    volume_m3=m3,
                    status="listed",
                    available=None,
                    raw_status=CONTAINER_RAW_STATUS + ("; option disabled in form" if option.disabled else ""),
                    extra={"mobile_container": True, "option_value": option.value, "option_disabled": option.disabled},
                )
            )
    for label, current, baseline in (
        ("storage sizes m2", size_values, params.get("baseline_sizes_m2") or []),
        ("Lagercontainer m3", container_volumes, params.get("baseline_containers_m3") or []),
    ):
        warning = _baseline_warning(label, current, baseline)
        if warning:
            warnings.append(warning)
    meta = {
        "availability_exposed": False,
        "prices_exposed": False,
        "catalogue_fingerprint_sha256": catalogue_fingerprint(sizes, container_values, agreement, order.headline),
        "order_page_modified_gmt": modified_gmt,
        "headline": order.headline,
        "agreement_types": agreement,
        "sizes_source": sizes_source,
        "watch_hits": order.watch_hits,
    }
    snapshot = FacilitySnapshot(
        facility_key=params.get("facility_key") or FACILITY_KEY,
        listings=listings,
        complete_catalog=True,
        meta=meta,
    )
    return snapshot, warnings


@register("source_h")
class SourceHAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        docs = self.documents()
        options = parse_container_page(docs["containers"]) if "containers" in docs else None
        params = {"include_containers": "containers" in docs, **self.params, "facility_key": self.facility_key}
        snapshot, warnings = build_snapshot(
            parse_order_page(self.html(client)), docs.get("schema"), options,
            parse_page_modified(docs.get("metadata")), params,
        )
        return SourceResult(self.source_key, [snapshot], list(client.fetches), warnings)
