"""배포 전 흐름은 플랫폼 기본 흐름으로 답하지 않고 「아직 준비 중」으로 닫는다(#463).

- resolve 의 200 몸통에 ``ready``: 기본 흐름에 배포 버전이 없으면 false.
- message: 배포 버전이 없는 흐름의 세션은 403 ``flow_not_ready`` 코드의 한국어 403(저장·답 없음). 키 주소의 미배포는 기존대로 404(resolve·stream).
- 흐름이 아예 없는 옛 조직·이미 버전에 고정된 대화는 막지 않는다.
"""
import pytest

from tests.by_app.flows.test_flow_embed import _flow, _slugged


def _post(client, sid):
    return client.post("/api/chat/message", {"session_id": sid, "content": "안녕"}, content_type="application/json")


@pytest.mark.django_db
def test_resolve_default_flow_without_deployed_version_is_not_ready(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _slugged(tenant, "nr-shop")
    _flow(tenant, "기본 상담", embed=False, public=True, deployed=False)

    body = client.get("/api/chat/resolve?slug=nr-shop").json()

    assert body["ready"] is False
    assert body["flow_name"] == "기본 상담"


@pytest.mark.django_db
def test_resolve_default_flow_deployed_is_ready(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _slugged(tenant, "ok-shop")
    _flow(tenant, "기본 상담", embed=False, public=True)

    assert client.get("/api/chat/resolve?slug=ok-shop").json()["ready"] is True


@pytest.mark.django_db
def test_resolve_tenant_without_any_flow_stays_ready(client, tenant_with_key):
    """흐름이 하나도 없는 옛 조직은 플랫폼 기본 흐름으로 계속 답한다."""
    tenant, _ = tenant_with_key
    _slugged(tenant, "legacy-shop")

    assert client.get("/api/chat/resolve?slug=legacy-shop").json()["ready"] is True


@pytest.mark.django_db
def test_resolve_keyed_flow_is_ready(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _slugged(tenant, "key-shop")
    flow = _flow(tenant, "키 흐름")

    assert client.get(f"/api/chat/resolve?slug=key-shop&flow={flow.embed_key}").json()["ready"] is True


@pytest.mark.django_db
def test_message_to_undeployed_default_flow_is_403_not_ready_and_saves_nothing(client, tenant_with_key):
    from apps.chat.models import ChatMessage

    tenant, _ = tenant_with_key
    _slugged(tenant, "undeployed-shop")
    _flow(tenant, "기본 상담", embed=False, public=True, deployed=False)
    sid = client.get("/api/chat/stream?slug=undeployed-shop&visitor_id=v-nr")["X-Session-Id"]

    resp = _post(client, sid)

    assert resp.status_code == 403
    assert resp.json() == {"detail": "아직 준비 중인 상담입니다.", "code": "flow_not_ready"}
    assert not ChatMessage.objects.filter(session_id=sid).exists()


@pytest.mark.django_db
def test_message_to_deployed_default_flow_is_accepted(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _slugged(tenant, "deployed-shop")
    _flow(tenant, "기본 상담", embed=False, public=True)
    sid = client.get("/api/chat/stream?slug=deployed-shop&visitor_id=v-ok")["X-Session-Id"]

    assert _post(client, sid).status_code == 202


@pytest.mark.django_db
def test_message_for_tenant_without_flows_is_still_accepted(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _slugged(tenant, "noflow-shop")
    sid = client.get("/api/chat/stream?slug=noflow-shop&visitor_id=v-none")["X-Session-Id"]

    assert _post(client, sid).status_code == 202


@pytest.mark.django_db
def test_session_already_pinned_to_a_version_keeps_going(client, tenant_with_key):
    """이미 배포 버전에 고정된 대화는 흐름이 바뀌어도 이어 간다(배포가 진행 중 대화를 바꾸지 않는다)."""
    from apps.chat.models import ChatSession
    from apps.flows.models import Flow

    tenant, _ = tenant_with_key
    _slugged(tenant, "pinned-shop")
    flow = _flow(tenant, "기본 상담", embed=False, public=True)
    sid = client.get("/api/chat/stream?slug=pinned-shop&visitor_id=v-pin")["X-Session-Id"]
    ChatSession.objects.filter(pk=sid).update(flow_version=flow.deployed_version)
    Flow.objects.filter(pk=flow.pk).update(deployed_version=None)

    assert _post(client, sid).status_code == 202
