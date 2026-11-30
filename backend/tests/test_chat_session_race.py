"""위젯 첫 연결이 동시에 두 번 와도 (tenant, visitor, flow) 마다 열린 세션은 하나다(#416).

두 요청이 「조회 → 없음」을 모두 지난 다음에야 만들기로 넘어가게 ``pre_save`` 에서 둘을 맞춘다 —
순차로 부르면 고치기 전에도 통과하므로(#401 의 함정) 실제로 겹치게 한다.
"""
import threading

import pytest
from django.db.models.signals import pre_save
from django.test import Client


def _default_flow(tenant):
    from apps.flows.defaults import DEFAULT_FLOW
    from apps.flows.models import Flow, FlowDraft, FlowVersion

    flow = Flow.objects.create(tenant=tenant, name="기본", is_public=True)
    FlowDraft.objects.create(flow=flow, graph=DEFAULT_FLOW)
    flow.deployed_version = FlowVersion.objects.create(flow=flow, graph=DEFAULT_FLOW)
    flow.save(update_fields=["deployed_version", "updated_at"])
    return flow


def _connect_twice_at_once(url: str) -> list[int]:
    from apps.chat.models import ChatSession

    gate = threading.Barrier(2, timeout=5)

    def hold_until_both_checked(sender, instance, **kwargs) -> None:
        try:
            gate.wait()  # 둘 다 「없음」을 본 뒤에 만들기로 간다
        except threading.BrokenBarrierError:
            pass  # 한쪽이 만들기까지 오지 않는 구현(잠금 등)이면 기다리지 않는다

    codes: list[int] = []
    lock = threading.Lock()

    def worker() -> None:
        from django.db import connection

        try:
            code = Client(raise_request_exception=False).get(url).status_code
            with lock:
                codes.append(code)
        finally:
            connection.close()

    pre_save.connect(hold_until_both_checked, sender=ChatSession, dispatch_uid="race-416")
    try:
        threads = [threading.Thread(target=worker) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    finally:
        pre_save.disconnect(sender=ChatSession, dispatch_uid="race-416")
    return codes


@pytest.mark.parametrize("with_flow", [False, True], ids=["no-flow", "default-flow"])
@pytest.mark.django_db(transaction=True)
def test_two_concurrent_first_connections_share_one_session(tenant_with_key, with_flow) -> None:
    from apps.chat.models import ChatSession

    tenant, _ = tenant_with_key
    tenant.slug = "race-shop"
    tenant.save(update_fields=["slug"])
    flow = _default_flow(tenant) if with_flow else None
    url = "/api/chat/stream?slug=race-shop&visitor_id=v-race"

    codes = _connect_twice_at_once(url)

    assert codes == [200, 200]
    sessions = ChatSession.objects.filter(tenant_id=tenant.id, visitor_id="v-race", ended_at=None, is_test=False)
    assert sessions.count() == 1
    assert sessions.get().flow_id == (flow.id if flow else None)

    again = Client(raise_request_exception=False).get(url)
    assert again.status_code == 200
    assert again["X-Session-Id"] == str(sessions.get().id)


@pytest.mark.django_db
def test_migration_closes_existing_duplicates_keeping_the_oldest(tenant_with_key) -> None:
    """제약 전에 이미 생긴 중복(운영 DB)은 가장 오래된 세션만 열어 두고 닫는다 — 행은 지우지 않는다."""
    import importlib
    from datetime import timedelta

    from django.apps import apps as django_apps
    from django.db import connection
    from django.utils import timezone

    from apps.chat.models import ChatMessage, ChatSession

    mig = importlib.import_module("apps.chat.migrations.0005_chatsession_one_open_per_visitor_flow")
    tenant, _ = tenant_with_key
    (constraint,) = [c for c in ChatSession._meta.constraints if c.name == "chat_session_one_open_per_visitor_flow"]
    with connection.schema_editor() as editor:  # 시험 트랜잭션 안이라 끝나면 되돌아간다
        editor.remove_constraint(ChatSession, constraint)
    old = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-dup")
    dups = [ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-dup") for _ in range(2)]
    ChatSession.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(minutes=1))
    ChatMessage.objects.create(session=dups[0], role=ChatMessage.ROLE_USER, content="남는다")
    other = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-alone")

    mig.close_duplicate_open_sessions(django_apps, None)

    still_open = set(ChatSession.objects.filter(ended_at__isnull=True).values_list("id", flat=True))
    assert still_open == {old.id, other.id}
    assert ChatSession.objects.filter(visitor_id="v-dup").count() == 3
    assert ChatMessage.objects.filter(session=dups[0]).exists()
    with connection.schema_editor() as editor:
        editor.execute("SET CONSTRAINTS ALL IMMEDIATE")  # 마이그레이션과 같은 순서
        editor.add_constraint(ChatSession, constraint)  # 정리한 뒤라 제약이 걸린다
