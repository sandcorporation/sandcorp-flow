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

    @property
    def done(self) -> bool:
        return not self._thread.is_alive()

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


def lock_waiters() -> int:
    """지금 DB 락을 기다리며 멈춘 연결 수(이 시험 DB 안) — 「다른 스레드가 잠금에 막혔다」는 사건을 본다."""
    from django.db import connection

    with connection.cursor() as cur:
        # 열린 트랜잭션 안에서는 pg_stat_activity 스냅샷이 처음 읽은 때로 굳는다 — 매번 비워 지금 상태를 본다.
        cur.execute("SELECT pg_stat_clear_snapshot()")
        cur.execute(
            "SELECT count(*) FROM pg_stat_activity "
            "WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()"
        )
        return cur.fetchone()[0]


def wait_for_lock_waiters(n: int = 1) -> None:
    """스레드 ``n`` 개가 DB 락에 막힐 때까지 기다린다(사건 기다리기 — 고정 시간 대기가 아니다)."""
    gate = threading.Event()
    for _ in range(int(SAFETY_TIMEOUT / 0.005)):
        if lock_waiters() >= n:
            return
        gate.wait(0.005)
    raise AssertionError(f"락을 기다리는 연결이 {n}개가 되지 않았다")


def wait_blocked_or_done(worker: Worker) -> None:
    """``worker`` 가 끝나거나 DB 락에 막힐 때까지 기다린다 — 잠금이 없는 구현은 끝나고, 잠금이 있는 구현은 막힌다."""
    gate = threading.Event()
    for _ in range(int(SAFETY_TIMEOUT / 0.005)):
        if worker.done or lock_waiters() > 0:
            return
        gate.wait(0.005)
    raise AssertionError("스레드가 끝나지도 락에 막히지도 않았다")


class Rendezvous:
    """``n`` 개 스레드가 같은 지점에서 만난 뒤 함께 나아가게 한다.

    잠금으로 직렬화된 구현에서는 한쪽이 지점에 오기 전에 DB 락에 막힌다 — 그 사건(락 대기)도 「만남」으로 쳐서
    기다리지 않고 지나간다(안 그러면 고친 코드에서 안전 시간만큼 멈춘다).
    """

    def __init__(self, n: int) -> None:
        self._n = n
        self._arrived = 0
        self._lock = threading.Lock()
        self._all = threading.Event()

    def arrive(self) -> None:
        with self._lock:
            self._arrived += 1
            if self._arrived >= self._n:
                self._all.set()
        for _ in range(int(SAFETY_TIMEOUT / 0.005)):
            if self._all.is_set() or lock_waiters() > 0:
                return
            self._all.wait(0.005)
