"""Extract catalogue facts from visible text with configured patterns."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from bs4 import BeautifulSoup

from storagemon.adapters import register
from storagemon.adapters._documents import DocumentAdapter
from storagemon.adapters.base import (
    CATEGORIES,
    STATUSES,
    FacilitySnapshot,
    ListingObs,
    SourceError,
    SourceLayoutChanged,
    SourceResult,
)
from storagemon.http import PoliteClient

DROP_TAGS = ["script", "style", "noscript", "template", "svg"]
PLACEHOLDER_RE = re.compile(r"\{(\w+)\}")


@dataclass
class Page:
    url: str
    body: bytes
    status_code: int = 200
    final_url: str | None = None
    last_modified: str | None = None
    etag: str | None = None


def extract_main_text(body: bytes | str, main_selector: str | None = None) -> str:
    soup = BeautifulSoup(body, "html.parser", from_encoding="utf-8" if isinstance(body, bytes) else None)
    for tag in soup(DROP_TAGS):
        tag.decompose()
    root = soup.select_one(main_selector) if main_selector else (soup.find("main") or soup.body or soup)
    if root is None:
        return ""
    lines = (" ".join(line.split()) for line in root.get_text("\n", strip=True).splitlines())
    return "\n".join(line for line in lines if line)


def text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def combined_fingerprint(page_hashes: dict[str, str]) -> str:
    return hashlib.sha256(json.dumps(page_hashes, sort_keys=True).encode("utf-8")).hexdigest()


def parse_nok(value: str | None) -> int | None:
    if value is None:
        return None
    digits = re.sub(r"[\s.]", "", value).split(",")[0]
    return int(digits) if digits.isdigit() else None


def parse_number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return float(re.sub(r"\s", "", value).replace(",", "."))
    except ValueError:
        return None


def render(template: str, context: dict[str, Any]) -> str:
    def substitute(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in context:
            raise SourceError(f"source_g config: unknown placeholder {{{key}}} in {template!r}")
        value = context[key]
        return "n/a" if value is None else str(value)
    return PLACEHOLDER_RE.sub(substitute, template)


def _group(match: re.Match[str], group: int | None = None) -> str | None:
    if group is None:
        group = 1 if match.groups() else 0
    return match.group(group)


def evaluate_markers(combined: str, markers: dict[str, str]) -> dict[str, bool]:
    return {name: bool(re.search(regex, combined)) for name, regex in markers.items()}


def evaluate_captures(texts: dict[str, str], combined: str, captures: dict[str, Any]) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for name, spec in captures.items():
        spec = {"regex": spec} if isinstance(spec, str) else spec
        m = re.search(spec["regex"], _text_for(texts, combined, spec.get("url")))
        value = _group(m, spec.get("group")) if m else None
        out[name] = " ".join(value.split()) if value is not None else None
    return out


def _text_for(texts: dict[str, str], combined: str, url: str | None) -> str:
    if url is None:
        return combined
    if url not in texts:
        raise SourceError(f"source_g config: url {url!r} is not in the supplied pages")
    return texts[url]


def _convert(value: str | None, kind: str) -> Any:
    if value is None:
        return None
    if kind == "int":
        return parse_nok(value)
    if kind == "float":
        return parse_number(value)
    return " ".join(value.split())


def _extra_value(spec: Any, text: str, context: dict[str, Any], size_m2: float | None) -> tuple[Any, bool]:
    if isinstance(spec, str):
        return render(spec, context), False
    if not isinstance(spec, dict):
        return spec, False
    regex: str | None
    if "tiers" in spec:
        if size_m2 is None:
            return None, False
        regex = next(
            (t["regex"] for t in spec["tiers"] if t.get("max") is None or size_m2 <= float(t["max"])),
            None,
        )
        if regex is None:
            return None, False
    else:
        regex = spec["regex"]
    m = re.search(regex, text)
    if not m:
        return None, True
    return _convert(_group(m, spec.get("group")), spec.get("type", "str")), False


def _make_listing(
    definition: dict[str, Any],
    text: str,
    groups: tuple[str | None, ...],
    base_context: dict[str, Any],
    warnings: list[str],
) -> ListingObs:
    context = {**base_context, **{str(i): g for i, g in enumerate(groups)}}
    external_id = render(definition["external_id"], context).strip()
    name = render(definition.get("name") or definition["external_id"], context).strip()
    category = definition.get("category", "other")
    status = definition.get("status", "listed")
    if category not in CATEGORIES or status not in STATUSES:
        raise SourceError(f"source_g config: invalid category/status {category!r}/{status!r} for {external_id}")
    def number(key: str) -> float | None:
        value = definition.get(key)
        if value is None or isinstance(value, (int, float)):
            return None if value is None else float(value)
        return parse_number(render(str(value), context))
    size_m2, volume_m3 = number("size_m2"), number("volume_m3")
    price: int | None = None
    if definition.get("price_regex"):
        m = re.search(definition["price_regex"], text)
        price = parse_nok(_group(m)) if m else None
        if price is None:
            warnings.append(f"{external_id}: price_regex found no price")
    promo: str | None = None
    if definition.get("promo_regex"):
        m = re.search(definition["promo_regex"], text)
        promo = _convert(_group(m), "str") if m else None
    extra: dict[str, Any] = {}
    for key, spec in (definition.get("extra") or {}).items():
        extra[key], missed = _extra_value(spec, text, context, size_m2)
        if missed:
            warnings.append(f"{external_id}: extra {key} regex matched nothing")
    context.update(extra)
    raw_status = render(definition["raw_status"], context)[:1000] if definition.get("raw_status") else None
    return ListingObs(
        external_id=external_id,
        granularity="type",
        name=name,
        category=category,
        size_m2=size_m2,
        volume_m3=volume_m3,
        price_nok=price,
        promo_text=promo,
        status=status,
        available=None,
        raw_status=raw_status,
        extra=extra,
    )


def build_listings(
    texts: dict[str, str],
    combined: str,
    definitions: list[dict[str, Any]],
    base_context: dict[str, Any],
) -> tuple[list[ListingObs], list[str]]:
    listings: list[ListingObs] = []
    warnings: list[str] = []
    seen: set[str] = set()
    for index, definition in enumerate(definitions):
        if not isinstance(definition, dict) or not isinstance(definition.get("external_id"), str):
            raise SourceError(f"source_g config: listing definition #{index} needs an external_id template")
        text = _text_for(texts, combined, definition.get("url"))
        scope = text
        within_match: re.Match[str] | None = None
        if definition.get("within"):
            within_match = re.search(definition["within"], text)
            scope = (_group(within_match) or "") if within_match else ""
        matches: list[tuple[str | None, ...]]
        if definition.get("each"):
            matches = [(m.group(0), *m.groups()) for m in re.finditer(definition["each"], scope)]
        elif definition.get("within"):
            matches = [(within_match.group(0), *within_match.groups())] if within_match else []
        else:
            matches = [("",)]
        if not matches and definition.get("required"):
            raise SourceLayoutChanged(
                f"required listing definition #{index} ({definition['external_id']}) matched nothing - review manually"
            )
        for groups in matches:
            obs = _make_listing(definition, text, groups, base_context, warnings)
            if obs.external_id in seen:
                continue
            seen.add(obs.external_id)
            listings.append(obs)
    return listings, warnings


def parse_pages(pages: list[Page], params: dict[str, Any]) -> tuple[FacilitySnapshot, list[str]]:
    texts: dict[str, str] = {}
    page_meta: dict[str, dict[str, Any]] = {}
    for page in pages:
        text = extract_main_text(page.body, params.get("main_selector"))
        if not text:
            raise SourceLayoutChanged(f"no text found at {page.url}")
        texts[page.url] = text
        info: dict[str, Any] = {
            "status_code": page.status_code,
            "last_modified": page.last_modified,
            "etag": page.etag,
            "text_sha256": text_sha256(text),
            "text_chars": len(text),
        }
        if page.final_url and page.final_url != page.url:
            info["final_url"] = page.final_url
        page_meta[page.url] = info
    combined = "\n".join(texts.values())
    missing = [regex for regex in params.get("expect") or [] if not re.search(regex, combined)]
    if missing:
        raise SourceLayoutChanged(f"expected text not found: {missing} - review manually")
    markers = evaluate_markers(combined, params.get("markers") or {})
    captures = evaluate_captures(texts, combined, params.get("captures") or {})
    context: dict[str, Any] = {**captures, "markers": ", ".join(n for n, hit in markers.items() if hit) or "none"}
    definitions = params.get("listings") or []
    listings, warnings = build_listings(texts, combined, definitions, context)
    if definitions and not listings:
        raise SourceLayoutChanged("no listing definition matched the page text - review manually")
    meta = {
        "availability_exposed": False,
        "page_fingerprint_sha256": combined_fingerprint({url: m["text_sha256"] for url, m in page_meta.items()}),
        "pages": page_meta,
        "markers": markers,
        "captures": captures,
    }
    snapshot = FacilitySnapshot(
        facility_key=params["facility_key"],
        listings=listings,
        complete_catalog=bool(params.get("complete_catalog", True)),
        meta=meta,
    )
    return snapshot, warnings


@register("source_g")
class SourceGAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        pages = self.documents().get("pages")
        if pages is not None:
            if not isinstance(pages, dict) or not pages:
                raise SourceLayoutChanged("documents.pages must be a non-empty mapping")
            inputs = [Page(key, body.encode("utf-8")) for key, body in pages.items()]
        else:
            inputs = [Page(self.params.get("url", "main"), self.html(client).encode("utf-8"))]
        snapshot, warnings = parse_pages(inputs, {**self.params, "facility_key": self.facility_key})
        return SourceResult(self.source_key, [snapshot], list(client.fetches), warnings)
