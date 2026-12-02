"""경쟁 시험 도우미 — 진짜 스레드·장벽으로 겹치게 한다(순차 호출은 고치기 전에도 통과한다, #401).

모든 대기는 사건(Event·Barrier)으로 하고 시간 제한은 멈춰 버린 시험을 끊는 안전망일 뿐이다.
"""
from __future__ import annotations

import threading
from typing import Any, Callable

SAFETY_TIMEOUT = 10


class Worker:
    """스레드 하나에서 ``fn`` 을 돌려 결과(또는 예외)를 담는다. 끝나면 이 스레드의 DB 연결을 닫는다."""

    def __init__(self, fn: Callable[[], Any]) -> None:
        self.result: Any = None
        self.error: BaseException | None = None
        self._fn = fn
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        from django.db import connection

        try:
            self.result = self._fn()
        except BaseException as e:  # noqa: BLE001 — 시험이 단언으로 본다
            self.error = e
        finally:
            connection.close()

    def start(self) -> "Worker":
        self._thread.start()
        return self

    def join(self) -> Any:
        self._thread.join(SAFETY_TIMEOUT * 3)
        assert not self._thread.is_alive(), "스레드가 끝나지 않았다"
        if self.error is not None:
            raise self.error
        return self.result


def run_together(*fns: Callable[[], Any]) -> list[Worker]:
    """``fns`` 를 각자 스레드로 동시에 시작해 모두 끝날 때까지 기다린다(예외는 ``Worker.error`` 에 남는다)."""
    workers = [Worker(fn).start() for fn in fns]
    for w in workers:
        w._thread.join(SAFETY_TIMEOUT * 3)
        assert not w._thread.is_alive(), "스레드가 끝나지 않았다"
    return workers


class Checkpoint:
    """한 스레드를 지점에서 멈춰 세우고 다른 쪽이 할 일을 한 뒤 풀어 주는 장치.

    워커: ``cp.reach()`` — 도착을 알리고 풀릴 때까지 기다린다.
    시험: ``cp.wait_reached()`` — 워커가 도착할 때까지 기다린다 → 할 일 → ``cp.release()``.
    """

    def __init__(self) -> None:
        self._reached = threading.Event()
        self._go = threading.Event()

    def reach(self) -> None:
        self._reached.set()
        self._go.wait(SAFETY_TIMEOUT)

    def wait_reached(self) -> None:
        assert self._reached.wait(SAFETY_TIMEOUT), "워커가 지점에 오지 않았다"

    def release(self) -> None:
        self._go.set()
