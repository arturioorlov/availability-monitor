"""Normalize snapshots and confirm disappearances across complete observations."""
import math
from typing import Any
from dataclasses import dataclass


def normalise_promo_text(text: str | None) -> str | None:
    if text is None:
        return None
    norm = " ".join(text.split()).casefold()
    return norm or None


def to_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(str(value).replace(",", ".").strip())
    except ValueError:
        return None
    return number if math.isfinite(number) else None


@dataclass(frozen=True)
class Listing:
    code: str
    area: float
    promo: str | None


def listing(code, area, promo):
    value = to_float(area)
    if not isinstance(code, str) or not code.strip() or value is None or value <= 0:
        raise ValueError("Invalid observation")
    if promo is not None and not isinstance(promo, str):
        raise ValueError("Invalid label")
    return Listing(code.strip(), value, normalise_promo_text(promo))


def table(rows):
    return [listing(r["unit"], r["size"], r.get("note")) for r in rows]


def catalog(entries):
    return [listing(k, v["area"], v.get("label")) for k, v in entries.items()]


class Monitor:
    """One instance per source. Pass None for an unsuccessful poll."""

    def __init__(self):
        self.current = {}
        self.pending = set()
        self.last = None
        self.journal = []

    def observe(self, seq, rows):
        if type(seq) is not int or seq < 0:
            raise ValueError("Expected a non-negative sequence")
        if self.last is not None and seq <= self.last:
            return []
        if rows is None:
            return []
        batch = {}
        for row in rows:
            if row.code in batch:
                raise ValueError("Duplicate listing")
            batch[row.code] = row
        missing = self.current.keys() - batch.keys()
        confirmed = missing & self.pending
        events = []
        if self.last is not None:
            for key, entry in sorted(batch.items()):
                if key not in self.current:
                    events.append((seq, key, "added"))
                elif entry != self.current[key]:
                    events.append((seq, key, "changed"))
            events.extend((seq, key, "removed") for key in sorted(confirmed))
        self.pending = missing - confirmed
        self.current = {**batch, **{k: self.current[k] for k in self.pending}}
        self.last = seq
        self.journal.extend(events)
        return events


if __name__ == "__main__":
    feed = Monitor()
    feed.observe(0, table([{"unit": "A", "size": "3,5", "note": "Open"}]))
    feed.observe(1, None)
    feed.observe(2, catalog({"A": {"area": 3.5, "label": "open"}, "B": {"area": 5}}))
    feed.observe(3, [])
    feed.observe(4, [])
    print(feed.journal)
