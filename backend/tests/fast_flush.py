"""`transaction=True` 시험 뒤 DB 정리를 싸게 한다(#561).

장고의 `TransactionTestCase` 는 시험마다 `flush` 를 불러 표 전부를 TRUNCATE 하고 post_migrate 로 content type·권한·키트 역할을
다시 만든다(표 60여 개에서 시험당 약 0.1초, 직렬 전체에서 30초 넘음). 여기서는

- **기준 표**(장고 flush 바로 뒤에 차 있는 표 — migrate 가 채우는 기준 데이터)의 모양(행 수·xmin 합)을 기억해 두고,
- 기준이 그대로면 그 밖의 **차 있는 표**(와 그 표를 외래 키로 가리키는 표)만 TRUNCATE 한다,
- 기준 표가 하나라도 바뀌었거나, 지울 표가 기준 표까지 번지면 장고 flush 를 그대로 부르고 기준을 다시 잡는다.

남는 상태는 장고 flush 뒤와 같다(기준 데이터의 id 만 시험 사이에 바뀌지 않는다). 시퀀스는 원래도 되돌리지 않는다.
"""

from typing import Any, Literal

from django.core.management import call_command
from django.db import connections
from django.test.testcases import TransactionTestCase


class FastFlush:
    def __init__(self) -> None:
        self._tables: list[str] = []
        self._referencing: dict[str, set[str]] = {}
        self._baseline: dict[str, tuple[int, int]] | None = None

    def flush(self, connection: Any) -> Literal["full", "dirty"]:
        if self._baseline is not None:
            with connection.cursor() as cursor:
                if self._signatures(cursor, self._baseline) == self._baseline:
                    dirty = self._with_referencing(self._non_empty(cursor) - self._baseline.keys())
                    if not dirty & self._baseline.keys():
                        if dirty:
                            quoted = ", ".join(connection.ops.quote_name(t) for t in sorted(dirty))
                            cursor.execute(f"TRUNCATE {quoted}")
                        return "dirty"
        self._full(connection)
        return "full"

    def _full(self, connection: Any) -> None:
        call_command(
            "flush", verbosity=0, interactive=False, database=connection.alias,
            reset_sequences=False, allow_cascade=False, inhibit_post_migrate=False,
        )
        with connection.cursor() as cursor:
            self._tables = connection.introspection.django_table_names(only_existing=True, include_views=False)
            cursor.execute(
                "SELECT confrelid::regclass::text, conrelid::regclass::text FROM pg_constraint WHERE contype = 'f'"
            )
            self._referencing = {}
            for target, source in cursor.fetchall():
                self._referencing.setdefault(target.strip('"'), set()).add(source.strip('"'))
            self._baseline = self._signatures(cursor, self._non_empty(cursor))

    def _non_empty(self, cursor: Any) -> set[str]:
        cursor.execute(" UNION ALL ".join(f"SELECT '{t}' WHERE EXISTS (SELECT 1 FROM \"{t}\")" for t in self._tables))
        return {row[0] for row in cursor.fetchall()}

    @staticmethod
    def _signatures(cursor: Any, tables: Any) -> dict[str, tuple[int, int]]:
        """표마다 (행 수, 행을 쓴 트랜잭션 번호의 합) — 넣기·지우기는 수가, 고치기는 합이 바뀐다."""
        if not tables:
            return {}
        cursor.execute(" UNION ALL ".join(
            f"SELECT '{t}', count(*), coalesce(sum(xmin::text::bigint), 0) FROM \"{t}\"" for t in tables
        ))
        return {name: (int(count), int(total)) for name, count, total in cursor.fetchall()}

    def _with_referencing(self, tables: set[str]) -> set[str]:
        out = set(tables)
        queue = list(tables)
        while queue:
            for source in self._referencing.get(queue.pop(), ()):
                if source not in out:
                    out.add(source)
                    queue.append(source)
        return out


def install() -> None:
    """장고의 시험 뒤 flush 를 `FastFlush` 로 바꾼다. DB 하나·기본 설정이 아닌 시험(available_apps·serialized_rollback)은 장고 그대로."""
    original = TransactionTestCase._fixture_teardown
    fast = FastFlush()

    def teardown(self: Any) -> None:
        names = list(self._databases_names(include_mirrors=False))
        if self.available_apps is not None or self.serialized_rollback or names != ["default"]:
            original(self)
            return
        fast.flush(connections["default"])

    TransactionTestCase._fixture_teardown = teardown  # type: ignore[method-assign]
