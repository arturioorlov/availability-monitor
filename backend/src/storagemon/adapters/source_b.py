"""Pair price cells with status images or text and optional sitemap codes."""

from __future__ import annotations

import hashlib
import os
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from bs4 import BeautifulSoup, Tag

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
from storagemon.timeutil import app_tz

FACILITY_KEY = "example"
EXPECTED_ROWS = 1
FALLBACK_ROW_TO_CODE: dict[int, str] = {}
KNOWN_CELL_TO_CODE: dict[str, str] = {}

SLUG_RE = re.compile(r"unit-(\d+)--([ab])-(\d+)-+\.html", re.I)
SITEMAP_SLUG_RE = re.compile(r"unit-[^<\s]+?\.html", re.I)
CELL_ID_RE = re.compile(r"^imCell_\d+$")
SEGMENT_ID_RE = re.compile(r"^(imPageRow_\d+|imCell_\d+)$")
UNIT_TEXT_RE = re.compile(r"Pris\s*kr|Bod\s*str")
PRICE_RE = re.compile(r"Pris\s*kr\.?:?\s*(\d[\d .]*)")
NUM = r"(\d+(?:[.,]\d+)?)"
M2_RE = re.compile(NUM + r"\s*m(?:2|²)")
M3_RE = re.compile(NUM + r"\s*m(?:3|³)")
PROMO_RE = re.compile(r"tilbud|kampanje|rabatt|gratis|halv\s*pris|førpris|før\s*kr|nå\s*kun|spar\s|\d\s*%", re.I)
STRIKE_CSS_RE = re.compile(r"line-through", re.I)
PRICE_TOKEN_RE = re.compile(r"(\d[\d .]*\d|\d)\s*(?:,-|-|kr)")
TICKS_RE = re.compile(r"[\w-]+\.css\?[\w-]*?-(\d{17,19})")
ELECTRICITY_RE = re.compile(r"strøm|strom", re.I)
WAITLIST_RE = re.compile(r"venteliste", re.I)


@dataclass
class SourceBRow:
    index: int
    cell_id: str
    text: str
    img: str | None = None
    href: str | None = None
    status_text: str | None = None
    struck: list[int] = field(default_factory=list)


@dataclass
class PricePage:
    rows: list[SourceBRow]
    pairing: str
    content_sha256: str | None
    page_generated_at: datetime | None
    page_promo: str | None
    warnings: list[str] = field(default_factory=list)


def slug_to_code(slug: str | None) -> tuple[int | None, str | None]:
    m = SLUG_RE.search(slug or "")
    if not m:
        return None, None
    return int(m.group(1)), f"{m.group(2).upper()}-{int(m.group(3))}"


def parse_price(text: str) -> int | None:
    m = PRICE_RE.search(text)
    if not m:
        return None
    digits = re.sub(r"[ .]", "", m.group(1))
    return int(digits) if digits.isdigit() else None


def parse_size(text: str) -> tuple[float | None, float | None, str | None, str | None]:
    m2, m3 = M2_RE.search(text), M3_RE.search(text)
    raw2, raw3 = (m2.group(1) if m2 else None), (m3.group(1) if m3 else None)
    return _num(raw2), _num(raw3), raw2, raw3


def _num(value: str | None) -> float | None:
    return float(value.replace(",", ".")) if value else None


def parse_page_generated(html: str) -> datetime | None:
    m = TICKS_RE.search(html)
    if not m:
        return None
    return (datetime(1, 1, 1) + timedelta(microseconds=int(m.group(1)) // 10)).replace(microsecond=0)


def classify_button(img: str | None, href: str | None) -> tuple[bool | None, str | None]:
    base = os.path.basename(img or "").lower()
    green = bool(re.search(r"gronn|grønn|bestill|ledig", base))
    red = bool(re.search(r"utleid|(^|[-_])rod([-_.]|$)|opptatt|utsolgt", base))
    has_order_link = bool(SLUG_RE.search(href or ""))
    if green and not red:
        return True, None if has_order_link else "green image without order link"
    if red and not green:
        return False, "leftover order link under red image" if has_order_link else None
    return None, f"unknown/ambiguous button image {img!r}" + (" with order link" if has_order_link else "")


def classify_text(status_text: str | None) -> tuple[bool | None, str | None]:
    t = (status_text or "").lower()
    if re.search(r"utleid|opptatt|utsolgt|fullt", t):
        return False, f"no button image; text status {status_text!r}"
    if re.search(r"venteliste|ring oss|kontakt oss|ta kontakt", t):
        return None, f"no button image; waitlist/contact text {status_text!r}"
    if re.search(r"ledig|bestill", t):
        return True, f"no button image; text status {status_text!r}"
    return None, None


def detect_promo(text: str, struck: list[int], list_price: int | None) -> tuple[int | None, int | None, str | None]:
    promo_text = text[:200] if (PROMO_RE.search(text) or struck) else None
    promo_price = None
    if struck:
        prices = [int(re.sub(r"[ .]", "", p)) for p in PRICE_TOKEN_RE.findall(text)]
        others = [p for p in prices if p not in struck]
        if others:
            list_price, promo_price = struck[0], others[0]
    return list_price, promo_price, promo_text


def status_for(available: bool | None, status_text: str | None) -> Status:
    if available is True:
        return "available"
    if available is False:
        return "rented"
    if status_text and WAITLIST_RE.search(status_text):
        return "waitlist"
    return "unknown"


def _is_button_img(img: Tag) -> bool:
    src = str(img.get("src") or "").lower()
    return bool(src) and "symbolbilde" not in src and ("knapp" in src or "button" in src or "btn" in src)


def _struck_numbers(cell: Tag) -> list[int]:
    nums: list[int] = []
    for el in cell.find_all(True):
        if el.name in ("s", "del", "strike") or STRIKE_CSS_RE.search(str(el.get("style") or "")):
            nums += [int(re.sub(r"[ .]", "", n)) for n in re.findall(r"\d[\d .]*\d|\d", el.get_text(" ", strip=True))]
    return nums


def _is_unit_cell(cell: Tag) -> bool:
    return bool(UNIT_TEXT_RE.search(cell.get_text(" ")))


def _row_from_cells(index: int, price_cell: Tag, cells: list[Tag]) -> SourceBRow:
    row = SourceBRow(
        index=index,
        cell_id=str(price_cell["id"]),
        text=price_cell.get_text(" ", strip=True),
        struck=_struck_numbers(price_cell),
    )
    imgs = [i for c in cells for i in c.find_all("img") if _is_button_img(i)]
    if not imgs:
        other = [i for c in cells for i in c.find_all("img") if "symbolbilde" not in str(i.get("src") or "").lower()]
        if len(other) == 1:
            imgs = other
    if imgs:
        link = imgs[0].find_parent("a")
        row.img = str(imgs[0].get("src") or "") or None
        row.href = str(link.get("href")) if link is not None and link.get("href") else None
    extra = [
        c.get_text(" ", strip=True)
        for c in cells
        if c is not price_cell and not c.find("img") and c.get_text(strip=True)
    ]
    if extra:
        row.status_text = " | ".join(extra)[:200]
    return row


def _rows_by_segments(main: Tag) -> list[SourceBRow] | None:
    segments: list[list[Tag]] = []
    current: list[Tag] | None = None
    for el in main.find_all("div", id=SEGMENT_ID_RE):
        if str(el["id"]).startswith("imPageRow_"):
            current = []
            segments.append(current)
        elif current is not None and el.find_parent("div", id=CELL_ID_RE) is None:
            current.append(el)
    unit_segments = [s for s in segments if any(_is_unit_cell(c) for c in s)]
    if not unit_segments:
        return None
    for seg in unit_segments:
        if sum(_is_unit_cell(c) for c in seg) != 1:
            return None
        if sum(1 for c in seg for i in c.find_all("img") if _is_button_img(i)) > 1:
            return None
    return [
        _row_from_cells(n, next(c for c in seg if _is_unit_cell(c)), seg)
        for n, seg in enumerate(unit_segments, start=1)
    ]


def _rows_sequential(main: Tag, warnings: list[str]) -> list[SourceBRow]:
    rows: list[SourceBRow] = []
    current: SourceBRow | None = None
    for cell in main.find_all("div", id=CELL_ID_RE):
        text = cell.get_text(" ", strip=True)
        if "Pris kr" in text or "Bod str" in text:
            if current is not None:
                warnings.append(f"text cell {current.cell_id} had no button image before next unit row")
            current = SourceBRow(index=len(rows) + 1, cell_id=str(cell["id"]), text=text, struck=_struck_numbers(cell))
            rows.append(current)
            continue
        img = cell.find("img")
        if current is not None and img is not None and "symbolbilde" not in str(img.get("src") or ""):
            link = cell.find("a")
            current.img = str(img.get("src") or "") or None
            current.href = str(link.get("href")) if link is not None and link.get("href") else None
            current = None
    return rows


def _page_promo(content: Tag, rows: list[SourceBRow]) -> str | None:
    row_cells = {r.cell_id for r in rows}
    other = " ".join(
        c.get_text(" ", strip=True)
        for c in content.find_all("div", id=CELL_ID_RE)
        if c["id"] not in row_cells and not _is_unit_cell(c)
    )
    m = PROMO_RE.search(other)
    return other[max(0, m.start() - 80): m.end() + 80].strip() if m else None


def parse_price_page(html: str) -> PricePage:
    soup = BeautifulSoup(html, "html.parser")
    content = soup.find(id="imContent")
    main = content if isinstance(content, Tag) else soup
    warnings: list[str] = []
    rows = _rows_by_segments(main)
    pairing = "imPageRow"
    if rows is None:
        rows = _rows_sequential(main, warnings)
        pairing = "sequential" if rows else "none"
        if rows:
            warnings.insert(
                0, "X5 row segments are not 1 price cell + <=1 button each; fell back to document-order pairing"
            )
    return PricePage(
        rows=rows,
        pairing=pairing,
        content_sha256=hashlib.sha256(str(content).encode("utf-8")).hexdigest() if isinstance(content, Tag) else None,
        page_generated_at=parse_page_generated(html),
        page_promo=_page_promo(content, rows) if isinstance(content, Tag) else None,
        warnings=warnings,
    )


def parse_sitemap(xml: str) -> dict[int, str]:
    found: dict[int, str] = {}
    for slug in SITEMAP_SLUG_RE.findall(xml):
        row, code = slug_to_code(slug)
        if row is not None and code is not None:
            found[row] = code
    return found


def row_code_map(
    sitemap_codes: dict[int, str] | None, expected_rows: int = EXPECTED_ROWS
) -> tuple[dict[int, str], str]:
    mapping = dict(FALLBACK_ROW_TO_CODE)
    if not sitemap_codes:
        return mapping, "fallback"
    mapping.update(sitemap_codes)
    return mapping, "sitemap" if len(sitemap_codes) >= expected_rows else "sitemap+fallback"


def build_listings(
    page: PricePage,
    row_to_code: dict[int, str],
    *,
    mapping_source: str = "fallback",
    expected_rows: int = EXPECTED_ROWS,
    electricity_addon_nok: int | None = None,
) -> tuple[list[ListingObs], list[str]]:
    listings: list[ListingObs] = []
    warnings: list[str] = []
    rows_as_expected = len(page.rows) == expected_rows
    if not rows_as_expected:
        warnings.append(
            f"expected {expected_rows} rows, parsed {len(page.rows)}; page layout may have changed, "
            "row-number based unit codes are not used"
        )
    for row in page.rows:
        label = f"row {row.index} ({row.cell_id})"
        price, promo_price, promo_text = detect_promo(row.text, row.struck, parse_price(row.text))
        size_m2, volume_m3, raw2, raw3 = parse_size(row.text)
        if row.img:
            available, note = classify_button(row.img, row.href)
        else:
            available, note = classify_text(row.status_text)
            note = note or "no button image and no status text"
        if note:
            warnings.append(f"{label}: {note}")
        href_code = slug_to_code(row.href)[1]
        cell_code = KNOWN_CELL_TO_CODE.get(row.cell_id)
        row_code = row_to_code.get(row.index) if rows_as_expected else None
        code, code_source = next(
            ((c, src) for c, src in ((href_code, "href"), (cell_code, "cell_id"), (row_code, mapping_source)) if c),
            (None, None),
        )
        candidates = {c for c in (href_code, cell_code, row_code) if c}
        if len(candidates) > 1:
            warnings.append(f"{label}: unit code conflict href={href_code} cell={cell_code} row={row_code}")
            code_source = f"{code_source}(CONFLICT:{'/'.join(sorted(candidates))})"
        if code is None:
            warnings.append(f"{label}: unit code unknown, using row number")
        electricity = bool(ELECTRICITY_RE.search(row.text))
        extra: dict[str, Any] = {
            "unit_code": code,
            "row": row.index,
            "cell_id": row.cell_id,
            "button_img": row.img,
            "code_source": code_source,
            "electricity_option": electricity,
        }
        if electricity and electricity_addon_nok is not None:
            extra["electricity_addon_nok"] = electricity_addon_nok
        if row.status_text:
            extra["status_text"] = row.status_text
        raw_status = "; ".join(
            part
            for part in (
                f"row={row.index}",
                f"cell={row.cell_id}",
                f"img={row.img}",
                f"code_src={code_source}",
                f"status_text={row.status_text}" if row.status_text else "",
                f"note={note}" if note else "",
            )
            if part
        )
        listings.append(
            ListingObs(
                external_id=code or f"row{row.index:02d}",
                granularity="unit",
                name=f"Bod {code or '?'} {raw2 or '?'} m2 / {raw3 or '?'} m3",
                category="indoor_heated",
                size_m2=size_m2,
                volume_m3=volume_m3,
                price_nok=price,
                promo_price_nok=promo_price,
                promo_text=promo_text,
                status=status_for(available, row.status_text),
                available=available,
                raw_status=raw_status[:1000],
                extra=extra,
            )
        )
    duplicates = sorted(k for k, n in Counter(obs.external_id for obs in listings).items() if n > 1)
    if duplicates:
        warnings.append(f"duplicate unit codes on page: {', '.join(duplicates)}")
    return listings, warnings


def page_meta(page: PricePage, listings: list[ListingObs], mapping_source: str, expected_rows: int) -> dict[str, Any]:
    generated = page.page_generated_at
    meta: dict[str, Any] = {
        "content_sha256": page.content_sha256,
        "page_generated_at": generated.isoformat() if generated else None,
        "page_generated_at_utc": (
            generated.replace(tzinfo=app_tz()).astimezone(UTC).replace(tzinfo=None).isoformat() if generated else None
        ),
        "rows": len(page.rows),
        "expected_rows": expected_rows,
        "available_units": sum(1 for obs in listings if obs.available is True),
        "pairing": page.pairing,
        "code_mapping": mapping_source,
    }
    if page.page_promo:
        meta["page_promo_text"] = page.page_promo
    return meta


def parse_snapshot(
    html: str,
    sitemap_xml: str | None = None,
    *,
    facility_key: str = FACILITY_KEY,
    expected_rows: int = EXPECTED_ROWS,
    electricity_addon_nok: int | None = None,
) -> tuple[FacilitySnapshot, list[str]]:
    page = parse_price_page(html)
    if not page.rows:
        raise SourceLayoutChanged("source_b price page: no unit rows ('Pris kr' / 'Bod str') recognised")
    return snapshot_from_page(
        page,
        parse_sitemap(sitemap_xml) if sitemap_xml else None,
        facility_key=facility_key,
        expected_rows=expected_rows,
        electricity_addon_nok=electricity_addon_nok,
    )


def snapshot_from_page(
    page: PricePage,
    sitemap_codes: dict[int, str] | None,
    *,
    facility_key: str = FACILITY_KEY,
    expected_rows: int = EXPECTED_ROWS,
    electricity_addon_nok: int | None = None,
) -> tuple[FacilitySnapshot, list[str]]:
    row_to_code, mapping_source = row_code_map(sitemap_codes, expected_rows)
    listings, warnings = build_listings(
        page,
        row_to_code,
        mapping_source=mapping_source,
        expected_rows=expected_rows,
        electricity_addon_nok=electricity_addon_nok,
    )
    if page.page_promo:
        warnings.append(f"page-level promo-like text: {page.page_promo!r}")
    snapshot = FacilitySnapshot(
        facility_key=facility_key,
        listings=listings,
        complete_catalog=True,
        meta=page_meta(page, listings, mapping_source, expected_rows),
    )
    return snapshot, page.warnings + warnings


@register("source_b")
class SourceBAdapter(DocumentAdapter):
    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        html = self.html(client)
        snapshot, warnings = parse_snapshot(
            html, self.documents().get("sitemap"), facility_key=self.facility_key,
            expected_rows=self.params.get("expected_rows", EXPECTED_ROWS),
            electricity_addon_nok=self.params.get("electricity_addon_nok"),
        )
        return SourceResult(self.source_key, [snapshot], list(client.fetches), warnings)
