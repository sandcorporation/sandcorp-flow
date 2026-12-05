"""Operator 테넌트 API(#369): 대화 있는 테넌트 삭제(D1)·같은 이름 허용(#402)·숨은 체험 테넌트(D12)."""
import pytest
import datetime as dt

from apps.usage.kit import find_tenant
from apps.usage.models import TokenUsage
from tests.usage_rows import buckets


def _auth(operator_token):
    return {"HTTP_AUTHORIZATION": f"Bearer {operator_token}"}


def _create_tenant(client, operator_token, name):
    return client.post("/api/operator/tenants/", {"name": name}, content_type="application/json",
                       **_auth(operator_token))


def _rows_left(tenant_id) -> dict[str, int]:
    """이 테넌트 id를 가리키는 행 수(0이 아닌 것만). Django 모델은 ``tenant_id`` 칸(FK 포함)을 가진 것 전부,
    지식 그래프는 ``tenant_id`` 칸을 가진 ``kg_`` 표 전부(차원별 vec 표 포함). 감사용 event_store는 남긴다."""
    from django.apps import apps
    from django.db import connection

    from apps.events.models import EventStore
    from apps.tenants.models import Tenant

    left = {}
    if Tenant.objects.filter(pk=tenant_id).exists():
        left["tenants"] = 1
    for model in apps.get_models():
        if not model.__module__.startswith("apps."):  # 키트(sandcorp_kit) 표는 flow 요청이 행을 만들지 않고, 기본 매니저가 테넌트 문맥을 요구한다
            continue
        if model is EventStore or "tenant_id" not in {f.attname for f in model._meta.concrete_fields}:
            continue
        n = model._default_manager.filter(tenant_id=tenant_id).count()
        if n:
            left[model._meta.db_table] = n
    if find_tenant(tenant_id):
        left["kit_tenant"] = 1
    if buckets(tenant_id).exists():
        left["kit_usage_bucket"] = buckets(tenant_id).count()
    with connection.cursor() as cur:
        cur.execute(
            "SELECT table_name FROM information_schema.columns "
            "WHERE table_schema = current_schema() AND column_name = 'tenant_id' AND table_name LIKE 'kg\\_%%'"
        )
        for (table,) in cur.fetchall():
            cur.execute(f"SELECT count(*) FROM {table} WHERE tenant_id = %s", [str(tenant_id)])
            n = cur.fetchone()[0]
            if n:
                left[table] = n
    return left


def _fill(tenant, flow=None):
    """대화(메시지·Escalation·판단 기록)·배포 흐름·기억·문서·사용량·지식 그래프·멤버를 가진 테넌트로 만든다.
    ``flow``(배포 중 버전이 있는 흐름)를 안 주면 기본 흐름을 만든다."""
    from apps.chat.models import ChatMessage, ChatSession
    from apps.escalation.models import Escalation
    from apps.flows.defaults import ensure_default_flow
    from apps.flows.models import DecisionTrace
    from apps.memory.models import VisitorMemory
    from apps.rag.graph_store import GraphStore
    from apps.rag.models import Document
    from apps.usage.recording import record_usage
    from tests.utils import make_membership

    flow = flow or ensure_default_flow(tenant.id)
    assert flow.deployed_version is not None
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-1", flow=flow,
                                         flow_version=flow.deployed_version)
    ChatMessage.objects.create(session=session, role=ChatMessage.ROLE_USER, content="상담원 연결해 주세요")
    Escalation.objects.create(session=session, trigger_type=Escalation.TRIGGER_VISITOR)
    DecisionTrace.objects.create(tenant_id=tenant.id, session=session, flow_version=flow.deployed_version)
    VisitorMemory.objects.create(tenant_id=tenant.id, visitor_id="v-1", key="이름", value="모래")
    doc = Document.objects.create(tenant_id=tenant.id, name="안내.txt", mime_type="text/plain")
    record_usage(tenant.id, "chat", "m", input_tokens=3, output_tokens=2)
    TokenUsage.objects.create(tenant_id=tenant.id, call_type="chat", model="m", date=dt.date(2026, 11, 1))  # #714 전의 행
    graph = GraphStore(str(tenant.id))
    graph.ensure_vector_index(dimensions=4)
    graph.upsert_text_unit("u1", "영업시간 안내", [0.1, 0.2, 0.3, 0.4], source_document_id=str(doc.id))
    make_membership(tenant, "admin", name="관리자")
    return flow, session


@pytest.mark.django_db
def test_operator_deletes_a_tenant_with_conversations_and_a_deployed_flow_leaving_no_rows(
    client, operator_token, tenant_with_key
):
    from apps.chat.models import ChatMessage
    from apps.escalation.models import Escalation
    from apps.flows.models import FlowVersion

    tenant, _ = tenant_with_key
    flow, session = _fill(tenant)
    filled = _rows_left(tenant.id)  # 채운 것이 실제로 세어지는지(아래 0 검사가 빈 검사가 아니게)
    assert {"tenants", "flows", "memberships", "kg_text_unit", "kg_text_unit_vec_d4"} <= filled.keys(), filled
    assert len(filled) >= 10, filled

    response = client.delete(f"/api/operator/tenants/{tenant.id}", **_auth(operator_token))

    assert response.status_code == 204
    assert _rows_left(tenant.id) == {}
    assert not ChatMessage.objects.filter(session_id=session.id).exists()
    assert not Escalation.objects.filter(session_id=session.id).exists()
    assert not FlowVersion.objects.filter(flow_id=flow.id).exists()


@pytest.mark.django_db
def test_deleting_one_tenant_leaves_another_tenants_rows(client, operator_token, tenant_with_key):
    from apps.tenants.models import Tenant

    tenant, _ = tenant_with_key
    other = Tenant.objects.create_with_key(name="다른 가게", raw_key="other-key")
    _fill(tenant)
    _fill(other)
    before = _rows_left(other.id)

    assert client.delete(f"/api/operator/tenants/{tenant.id}", **_auth(operator_token)).status_code == 204

    assert _rows_left(other.id) == before


@pytest.mark.django_db
def test_try_tenant_delete_uses_the_same_cleanup():
    """체험 삭제도 같은 정리 함수를 거쳐 고아가 남지 않는다 — 배포 중 버전·대화·기억·문서·그래프·사용량까지 갖춘 체험 테넌트로.

    (비어 있는 체험 테넌트로는 정리 코드를 깨도 통과했다 — 정리 단계마다 지울 행이 실제로 있어야 이 시험이 막는다, #461.)
    """
    from apps.flows import services
    from apps.flows.models import Flow
    from apps.tenants import try_tenant
    from apps.tenants.models import Tenant

    created = try_tenant.create_try_tenant("shop_support")
    tenant = Tenant.objects.get(pk=created.tenant_id)
    version = services.save_version(tenant.id, created.flow_id).version
    Flow.objects.filter(pk=created.flow_id).update(deployed_version=version)  # 배포 경로는 체험을 거부한다 — 행으로 직접 둔다
    _fill(tenant, Flow.objects.get(pk=created.flow_id))
    filled = _rows_left(tenant.id)
    assert {"tenants", "flows", "chat_sessions", "documents", "visitor_memories", "token_usage", "kit_tenant", "kit_usage_bucket", "kg_text_unit", "kg_text_unit_vec_d4"} <= filled.keys(), filled
    assert len(filled) >= 10, filled

    try_tenant.delete_try_tenant(created.tenant_id)

    assert _rows_left(created.tenant_id) == {}


@pytest.mark.django_db
@pytest.mark.parametrize("second", ["RV-테넌트A", "rv-테넌트A"])
def test_creating_a_tenant_with_an_existing_name_succeeds(client, operator_token, second):
    """조직 이름은 겹쳐도 된다(대소문자만 다른 것 포함) — 서비스 전체 유일은 slug 만이다(#402)."""
    from apps.tenants.models import Tenant

    assert _create_tenant(client, operator_token, "rv-테넌트A").status_code == 201

    response = _create_tenant(client, operator_token, second)

    assert response.status_code == 201
    assert response.json()["name"] == second
    assert Tenant.objects.filter(name__iexact="rv-테넌트A").count() == 2


@pytest.mark.django_db
def test_operator_list_shows_slug_to_tell_same_named_tenants_apart(client, operator_token):
    from apps.tenants.models import Tenant

    first = _create_tenant(client, operator_token, "같은 이름").json()["id"]
    second = _create_tenant(client, operator_token, "같은 이름").json()["id"]
    Tenant.objects.filter(id=first).update(slug="same-a")

    listed = {t["id"]: t["slug"] for t in client.get("/api/operator/tenants/", **_auth(operator_token)).json()}

    assert (listed[first], listed[second]) == ("same-a", None)


def _hidden_ids():
    from apps.tenants import try_tenant

    return [try_tenant.create_try_tenant("shop_support").tenant_id, try_tenant.ensure_library()]


@pytest.mark.django_db
def test_operator_cannot_suspend_delete_or_invite_into_hidden_try_tenants(client, operator_token):
    from apps.tenants.models import Tenant, TenantInvite

    auth = _auth(operator_token)
    for tenant_id in _hidden_ids():
        assert client.patch(f"/api/operator/tenants/{tenant_id}/suspend", **auth).status_code == 404
        assert client.post(f"/api/operator/tenants/{tenant_id}/admin-invite", **auth).status_code == 404
        assert client.delete(f"/api/operator/tenants/{tenant_id}", **auth).status_code == 404
        tenant = Tenant.objects.get(pk=tenant_id)
        assert tenant.is_active
        assert not TenantInvite.objects.filter(tenant=tenant).exists()


@pytest.mark.django_db
def test_operator_created_tenant_has_brand_name_and_welcome_message(client, operator_token):
    """운영자 화면에서 만든 조직도 위젯 첫 화면이 비지 않는다 — 브랜드 텍스트=조직 이름, 환영 문구 기본값(#534)."""
    from apps.tenants.models import TenantConfig

    made = _create_tenant(client, operator_token, "운영자가 만든 가게")

    assert made.status_code == 201, made.content
    config = TenantConfig.objects.get(tenant_id=made.json()["id"])
    assert config.brand_name == "운영자가 만든 가게"
    assert config.welcome_message == "안녕하세요. 무엇을 도와드릴까요?"


@pytest.mark.django_db
def test_long_operator_tenant_name_is_cut_to_the_brand_name_limit(client, operator_token):
    from apps.tenants.models import TenantConfig

    made = _create_tenant(client, operator_token, "가" * 200)

    assert made.status_code == 201, made.content
    assert TenantConfig.objects.get(tenant_id=made.json()["id"]).brand_name == "가" * 100


# ── 정지 조직 되살리기(#554) ────────────────────────────────────────────────

def _suspend(client, operator_token, tenant_id):
    return client.patch(f"/api/operator/tenants/{tenant_id}/suspend", **_auth(operator_token))


def _reactivate(client, operator_token, tenant_id, body=None):
    return client.patch(f"/api/operator/tenants/{tenant_id}/reactivate", body or {}, content_type="application/json",
                        **_auth(operator_token))


@pytest.mark.django_db
def test_reactivating_restores_login_widget_address_and_refresh(client, operator_token, tenant_with_key):
    """정지 → 되살리기 → 정지 때 막힌 로그인(조직 고르기)·위젯 주소·키·refresh 가 다시 된다."""
    from apps.tenants.members import active_memberships
    from apps.tenants.models import Tenant
    from tests.utils import make_membership
    from tests.by_app.tenants.test_admin_auth import _member_login

    tenant, raw_key = tenant_with_key
    Tenant.objects.filter(pk=tenant.pk).update(slug="revive-co")
    membership = make_membership(tenant)
    _member_login(client, membership)
    assert _suspend(client, operator_token, tenant.id).status_code == 200
    assert client.post("/api/tenant/members/auth/refresh").json()["code"] == "tenant_suspended"
    assert client.get("/api/chat/resolve", {"slug": "revive-co"}).status_code == 404
    assert active_memberships(membership.user) == []
    assert Tenant.verify_key(raw_key) is None

    revived = _reactivate(client, operator_token, tenant.id, {"reason": "결제 확인됨"})

    assert revived.status_code == 200 and revived.json()["is_active"] is True
    assert "access_token" in client.post("/api/tenant/members/auth/refresh").json()
    assert client.get("/api/chat/resolve", {"slug": "revive-co"}).status_code == 200
    assert [m.tenant_id for m in active_memberships(membership.user)] == [tenant.id]
    assert Tenant.verify_key(raw_key) is not None


@pytest.mark.django_db
def test_reactivating_leaves_who_when_and_why_in_the_audit_record(client, operator_token, tenant_with_key):
    from apps.events.models import EventStore
    from apps.tenants.models import Operator

    tenant, _ = tenant_with_key
    _suspend(client, operator_token, tenant.id)

    _reactivate(client, operator_token, tenant.id, {"reason": "  오해로 정지  "})

    event = EventStore.objects.get(type="tenant.reactivated", aggregate_id=str(tenant.id))
    assert event.tenant_id == str(tenant.id) and event.occurred_at is not None
    assert event.payload["reason"] == "오해로 정지"  # 앞뒤 공백은 뗀다
    assert event.payload["by"] in Operator.objects.values_list("username", flat=True)
    assert event.payload["at"] == event.occurred_at.isoformat()


@pytest.mark.django_db
def test_reactivating_without_a_reason_works_with_an_empty_one(client, operator_token, tenant_with_key):
    from apps.events.models import EventStore

    tenant, _ = tenant_with_key
    _suspend(client, operator_token, tenant.id)

    assert _reactivate(client, operator_token, tenant.id).status_code == 200
    assert EventStore.objects.get(type="tenant.reactivated", tenant_id=str(tenant.id)).payload["reason"] == ""


@pytest.mark.django_db
def test_reactivating_an_active_tenant_is_a_409_and_records_nothing(client, operator_token, tenant_with_key):
    from apps.events.models import EventStore

    tenant, _ = tenant_with_key

    r = _reactivate(client, operator_token, tenant.id, {"reason": "x"})

    assert r.status_code == 409 and r.json()["code"] == "tenant_not_suspended"
    assert not EventStore.objects.filter(type="tenant.reactivated").exists()


@pytest.mark.django_db
def test_only_the_owner_can_reactivate(client, tenant_with_key):
    from apps.tenants.models import Tenant
    from tests.utils import make_membership, member_token

    tenant, _ = tenant_with_key
    admin_token = member_token(make_membership(tenant, "admin"))
    Tenant.objects.filter(pk=tenant.pk).update(is_active=False)
    url = f"/api/operator/tenants/{tenant.id}/reactivate"

    anonymous = client.patch(url)
    as_admin = client.patch(url, HTTP_AUTHORIZATION=f"Bearer {admin_token}")

    assert anonymous.status_code == 401 and as_admin.status_code in (401, 403)
    tenant.refresh_from_db()
    assert tenant.is_active is False  # 대표가 아니면 되살리지 못한다


@pytest.mark.django_db
def test_hidden_try_tenants_cannot_be_reactivated(client, operator_token):
    from apps.tenants import try_tenant
    from apps.tenants.models import Tenant

    lib_id = try_tenant.ensure_library()
    Tenant.objects.filter(pk=lib_id).update(is_active=False)

    assert _reactivate(client, operator_token, lib_id).status_code == 404


@pytest.mark.django_db(transaction=True)
def test_two_concurrent_reactivations_record_once(client, operator_token, tenant_with_key):
    """같은 조직을 동시에 되살려도 하나만 통과하고 감사 기록은 한 줄이다(진짜 동시 요청)."""
    import threading

    from django.db import connection
    from django.test import Client

    from apps.events.models import EventStore

    tenant, _ = tenant_with_key
    _suspend(client, operator_token, tenant.id)
    codes: list[int] = []
    lock = threading.Lock()

    def worker():
        try:
            code = _reactivate(Client(), operator_token, tenant.id, {"reason": "동시"}).status_code
            with lock:
                codes.append(code)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(codes) == [200, 409]
    assert EventStore.objects.filter(type="tenant.reactivated", tenant_id=str(tenant.id)).count() == 1
