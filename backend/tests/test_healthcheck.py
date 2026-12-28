import pytest

from storagemon.healthcheck import is_ready


@pytest.mark.parametrize('payload', [None, [], {}, {'db_ok': False, 'status': 'ok'}, {'db_ok': True, 'status': 'error'}])
def test_unusable_api_is_not_ready(payload):
    assert not is_ready(payload)
    assert not is_ready(payload, scheduler=True)


def test_stopped_scheduler_does_not_pass_readiness_but_api_stays_available():
    payload = {'db_ok': True, 'status': 'degraded', 'scheduler_alive': False}
    assert is_ready(payload)
    assert not is_ready(payload, scheduler=True)


def test_live_scheduler_passes():
    assert is_ready({'db_ok': True, 'status': 'ok', 'scheduler_alive': True}, scheduler=True)


def test_missing_scheduler_state_fails_closed():
    assert not is_ready({'db_ok': True, 'status': 'ok'}, scheduler=True)
