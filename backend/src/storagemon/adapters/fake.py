"""Test adapter: returns whatever listings its params describe.

params:
  facilities: [{facility_key, complete_catalog (default True), meta, listings: [ListingObs dicts]}]
  fetch: [url, ...]          GET each url through the PoliteClient first (use with MockTransport)
  raise: blocked | layout | forbidden | error | crash   raise the matching exception after fetching
  warnings: [str, ...]
"""

from __future__ import annotations

from datetime import datetime

from storagemon.adapters import register
from storagemon.adapters.base import (
    Adapter,
    FacilitySnapshot,
    ForbiddenRequest,
    SourceBlocked,
    SourceError,
    SourceLayoutChanged,
    SourceResult,
    listing_obs_from_dict,
)
from storagemon.http import PoliteClient

_ERRORS: dict[str, type[Exception]] = {
    "blocked": SourceBlocked,
    "layout": SourceLayoutChanged,
    "forbidden": ForbiddenRequest,
    "error": SourceError,
    "crash": RuntimeError,
}


@register("fake")
class FakeAdapter(Adapter):
    DEFAULT_PARAMS = {"facilities": [], "fetch": [], "raise": None, "warnings": []}

    def collect(self, client: PoliteClient, now: datetime) -> SourceResult:
        for url in self.params["fetch"]:
            client.get(url)
        error = self.params.get("raise")
        if error:
            raise _ERRORS[error](f"fake adapter asked to raise {error}")
        facilities = [
            FacilitySnapshot(
                facility_key=f["facility_key"],
                listings=[listing_obs_from_dict(item) for item in f.get("listings", [])],
                complete_catalog=f.get("complete_catalog", True),
                meta=dict(f.get("meta", {})),
            )
            for f in self.params["facilities"]
        ]
        return SourceResult(
            source_key=self.source_key,
            facilities=facilities,
            fetches=list(client.fetches),
            warnings=list(self.params["warnings"]),
        )
