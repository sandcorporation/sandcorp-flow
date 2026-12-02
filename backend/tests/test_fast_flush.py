"""`transaction=True` 시험 뒤 정리(`fast_flush`)는 시험이 만든 것만 지운다(#561).

장고 `flush` 는 표 전부를 TRUNCATE 하고 post_migrate 로 content type·권한·키트 역할을 다시 만든다(시험마다 0.1초). 바뀐 표만
지우되, 기준 데이터(migrate 뒤에 차 있는 표)가 바뀌었으면 장고 flush 로 되돌아가 다시 만든다.
"""

import pytest
from django.contrib.auth.models import Permission
from django.db import connection

from apps.tenants.models import Tenant
from fast_flush import FastFlush


def _permission_ids() -> list[int]:
    return list(Permission.objects.order_by("id").values_list("id", flat=True))


@pytest.mark.django_db(transaction=True)
def test_시험이_만든_행은_지우고_기준_데이터는_그대로_둔다() -> None:
    flush = FastFlush()
    flush.flush(connection)  # 첫 번은 장고 flush — 여기서 기준을 잡는다
    before = _permission_ids()
    assert before
    Tenant.objects.create_with_key(name="지울 조직", raw_key="k" * 40)

    assert flush.flush(connection) == "dirty"

    assert Tenant.objects.count() == 0
    assert _permission_ids() == before  # 다시 만들지 않았다


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("change", ["delete", "update", "insert"])
def test_기준_데이터가_바뀌면_전부_비우고_다시_만든다(change: str) -> None:
    flush = FastFlush()
    flush.flush(connection)
    codenames = sorted(Permission.objects.values_list("codename", flat=True))
    first = Permission.objects.order_by("id")[0]
    if change == "delete":
        first.delete()
    elif change == "update":
        Permission.objects.filter(pk=first.pk).update(name="바꾼 이름")
    else:
        Permission.objects.create(codename="made_by_test", name="x", content_type_id=first.content_type_id)

    assert flush.flush(connection) == "full"

    assert sorted(Permission.objects.values_list("codename", flat=True)) == codenames
    assert not Permission.objects.filter(name="바꾼 이름").exists()
