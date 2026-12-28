"""Container readiness checks. A successful HTTP response alone is insufficient."""
from __future__ import annotations

import argparse
import json
import sys
from urllib.error import URLError
from urllib.request import urlopen


def is_ready(payload: object, *, scheduler: bool = False) -> bool:
    if not isinstance(payload, dict) or payload.get('db_ok') is not True:
        return False
    if scheduler:
        return payload.get('status') == 'ok' and payload.get('scheduler_alive') is True
    return payload.get('status') in ('ok', 'degraded')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--scheduler', action='store_true')
    args = parser.parse_args()
    try:
        with urlopen('http://127.0.0.1:7410/api/health', timeout=5) as response:
            payload = json.load(response)
    except (URLError, OSError, ValueError):
        print('health endpoint unavailable or invalid', file=sys.stderr)
        return 1
    if not is_ready(payload, scheduler=args.scheduler):
        print('scheduler not ready' if args.scheduler else 'API not ready', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
