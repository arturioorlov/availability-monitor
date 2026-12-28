from datetime import datetime
from typing import get_args

from storagemon.api.analytics import EVENT_TYPE_GROUPS, SIZE_BUCKETS, size_bucket_key, utc_offset_segments
from storagemon.api.schemas import EventType
from storagemon.config import Settings
from storagemon.timeutil import app_tz

from .conftest import NOW, oslo


def test_summary_on_empty_database(session_factory, make_api):
    body = make_api(session_factory).get("/api/analytics/summary").json()
    assert body["facilities_total_monitored"] == 0 and body["data_since"] is None
    assert body["events_7d"]["total"] == 0 and body["avg_price_per_m2"] == []


def test_event_groups_cover_every_event_type():
    assert set(EVENT_TYPE_GROUPS) == set(get_args(EventType))
    assert set(EVENT_TYPE_GROUPS.values()) == {"availability", "prices", "promos", "catalog", "service"}


def test_analytics_require_auth(api_data, make_api):
    client = make_api(api_data.session_factory, settings=Settings(api_basic_user="u", api_basic_password="p"))
    for path in ("/api/analytics/summary", "/api/analytics/districts/timeseries", "/api/analytics/price-buckets"):
        assert client.get(path).status_code == 401, path


def utc(*args):
    return datetime(*args)


def test_default_ranges_and_validation(api):
    body = api.get("/api/analytics/districts/timeseries").json()
    assert body["bucket"] == "day" and len(body["bucket_starts"]) == 31
    assert body["end"] == oslo(NOW)
    hourly = api.get("/api/analytics/districts/timeseries?bucket=hour").json()
    assert len(hourly["bucket_starts"]) == 7 * 24 + 1
    assert api.get("/api/analytics/districts/timeseries?bucket=week").status_code == 422
    assert api.get("/api/analytics/districts/timeseries?from=2026-09-17&to=2026-09-01").status_code == 422
    too_long = api.get("/api/analytics/districts/timeseries?bucket=hour&from=2026-06-01&to=2026-09-01")
    assert too_long.status_code == 422 and "too long" in too_long.json()["detail"]
    assert api.get("/api/analytics/districts/timeseries?from=yesterday").status_code == 422
    future = api.get("/api/analytics/districts/timeseries?from=2026-09-20").json()
    assert future.get("detail")  # from after now


def test_offset_segments_find_the_dst_switch():
    segments = utc_offset_segments(app_tz(), utc(2026, 10, 20), utc(2026, 11, 1))
    assert segments == [(None, 7200), (utc(2026, 10, 25, 1), 3600)]
    assert utc_offset_segments(app_tz(), utc(2026, 9, 1), utc(2026, 9, 30)) == [(None, 7200)]


def test_size_bucket_boundaries():
    assert [key for key, *_ in SIZE_BUCKETS] == ["0-2", "2-4", "4-6", "6-9", "9-14", "14+"]
    cases = {0.5: "0-2", 2.0: "0-2", 2.01: "2-4", 4.0: "2-4", 6.0: "4-6", 9.0: "6-9", 14.0: "9-14", 14.1: "14+", 50: "14+"}
    assert {size: size_bucket_key(size) for size in cases} == cases
