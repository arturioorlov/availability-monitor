"""Dashboard analytics endpoints (dashboard spec §5.2); computations live in ``storagemon.api.analytics``.

- ``GET /api/analytics/summary``: KPI numbers for the overview page.
- ``GET /api/analytics/districts/timeseries?from=&to=&bucket=hour|day``: per district and bucket, the
  sum over facilities of their latest usable snapshot as of the bucket end. Defaults: ``bucket=day``
  over the last 30 days (``hour``: last 7 days); ``to`` is clipped to now; at most 745 hour or 400
  day buckets (422 otherwise). Day buckets are Europe/Oslo calendar days.
- ``GET /api/analytics/price-buckets?group=district|operator&category=&available_only=``: price per
  m² (list price of present listings) by size bucket (≤2, 2–4, 4–6, 6–9, 9–14, >14 m²; upper bound
  inclusive): median, mean, min, max and count per group plus an ``overall`` group.
"""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, status

from storagemon.adapters.base import Category
from storagemon.api.analytics import (
    AnalyticsRangeError,
    build_districts_timeseries,
    build_price_buckets,
    build_summary,
)
from storagemon.api.deps import DbSession, FromParam, Now, ToParam, time_range
from storagemon.api.schemas import AnalyticsSummaryOut, DistrictsTimeseriesOut, PriceBucketsOut

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/summary", response_model=AnalyticsSummaryOut)
def summary(session: DbSession, now: Now) -> AnalyticsSummaryOut:
    return build_summary(session, now)


@router.get("/districts/timeseries", response_model=DistrictsTimeseriesOut)
def districts_timeseries(
    session: DbSession,
    now: Now,
    from_: FromParam = None,
    to: ToParam = None,
    bucket: Literal["hour", "day"] = "day",
) -> DistrictsTimeseriesOut:
    start, end = time_range(from_, to)
    try:
        return build_districts_timeseries(session, bucket, start, end, now)
    except AnalyticsRangeError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None


@router.get("/price-buckets", response_model=PriceBucketsOut)
def price_buckets(
    session: DbSession,
    group: Literal["district", "operator"] = "district",
    category: Annotated[list[Category] | None, Query()] = None,
    available_only: bool = False,
) -> PriceBucketsOut:
    return build_price_buckets(session, group, list(category) if category else None, available_only)
