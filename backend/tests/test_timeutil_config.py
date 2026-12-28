from datetime import UTC, datetime, timedelta, timezone

import pytest

from storagemon.config import Settings, get_settings
from storagemon.timeutil import (
    ensure_utc_naive,
    in_peak_window,
    in_quiet_hours,
    now_utc,
    quiet_hours_length,
    to_oslo,
)


def test_now_utc_is_naive_and_close_to_real_utc():
    value = now_utc()
    assert value.tzinfo is None
    assert abs(datetime.now(UTC).replace(tzinfo=None) - value) < timedelta(seconds=5)


def test_to_oslo_handles_dst():
    summer = to_oslo(datetime(2026, 7, 1, 12, 0))
    winter = to_oslo(datetime(2026, 1, 15, 12, 0))
    assert (summer.hour, summer.utcoffset()) == (14, timedelta(hours=2))
    assert (winter.hour, winter.utcoffset()) == (13, timedelta(hours=1))


def test_ensure_utc_naive_converts_aware():
    aware = datetime(2026, 9, 17, 12, 0, tzinfo=timezone(timedelta(hours=2)))
    assert ensure_utc_naive(aware) == datetime(2026, 9, 17, 10, 0)
    assert ensure_utc_naive(datetime(2026, 9, 17, 10, 0)) == datetime(2026, 9, 17, 10, 0)


@pytest.mark.parametrize(
    ("utc", "expected"),
    [
        (datetime(2026, 9, 17, 12, 0), False),
        (datetime(2026, 9, 27, 21, 59), False),  # 23:59 Oslo on the 27th
        (datetime(2026, 9, 27, 22, 0), True),  # 00:00 Oslo on the 28th
        (datetime(2026, 9, 30, 12, 0), True),
        (datetime(2026, 10, 3, 21, 59), True),  # 23:59 Oslo on the 3rd
        (datetime(2026, 10, 3, 22, 0), False),  # 00:00 Oslo on the 4th
    ],
)
def test_in_peak_window_uses_oslo_day(utc, expected):
    assert in_peak_window(utc) is expected


@pytest.mark.parametrize(
    ("oslo_hour", "expected"),
    [(22, False), (23, True), (0, True), (5, True), (6, False), (12, False)],
)
def test_in_quiet_hours_wraps_midnight(oslo_hour, expected):
    utc = datetime(2026, 9, 17, oslo_hour, 30) - timedelta(hours=2)  # CEST = UTC+2
    assert in_quiet_hours(23, 6, utc) is expected


def test_in_quiet_hours_non_wrapping_and_disabled():
    utc_13_oslo = datetime(2026, 9, 17, 11, 0)
    assert in_quiet_hours(12, 14, utc_13_oslo) is True
    assert in_quiet_hours(14, 16, utc_13_oslo) is False
    assert in_quiet_hours(None, 6, utc_13_oslo) is False
    assert in_quiet_hours(5, 5, utc_13_oslo) is False


def test_quiet_hours_length():
    assert quiet_hours_length(23, 6) == 7
    assert quiet_hours_length(1, 5) == 4
    assert quiet_hours_length(None, None) == 0


def test_settings_defaults_and_env(monkeypatch):
    s = Settings(_env_file=None)
    assert s.http_user_agent == "Mozilla/5.0 (compatible; storagemon/1.0)"
    assert s.http_max_retries == 2 and s.alert_cooldown_min == 180 and s.store_raw is True
    monkeypatch.setenv("HTTP_MAX_RETRIES", "5")
    monkeypatch.setenv("store_raw", "false")
    get_settings.cache_clear()
    s2 = get_settings()
    assert s2.http_max_retries == 5 and s2.store_raw is False
    assert get_settings() is s2


def test_session_cookie_secure_is_tri_state(monkeypatch):
    assert Settings(_env_file=None).session_cookie_secure is None
    for value, expected in (("false", False), ("true", True), ("", None), ("  ", None)):
        monkeypatch.setenv("SESSION_COOKIE_SECURE", value)  # blank in .env must not crash the app
        get_settings.cache_clear()
        assert get_settings().session_cookie_secure is expected, value
