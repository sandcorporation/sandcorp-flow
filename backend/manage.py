#!/usr/bin/env python
import os
import sys


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")
    # migrate·긴 관리 명령은 DB statement_timeout(prod 설정, #696)에 걸리지 않는다. 필요하면 환경변수로 덮는다.
    os.environ.setdefault("DB_STATEMENT_TIMEOUT_MS", "0")
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError("Django not installed.") from exc
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
