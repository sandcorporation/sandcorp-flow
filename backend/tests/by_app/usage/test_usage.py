"""flow ↔ kit_usage 연결(#714) — LLM 콜백·임베딩의 테넌트 귀속, 사용량 화면 API, Langfuse 설정.

일 버킷 증분·단가 계산·일 경계 자체는 키트가 시험한다.
"""
import uuid

import pytest
from sandcorp_kit.usage.models import UsageBucket

from apps.usage.recording import record_embedding_usage, record_usage
from tests.usage_rows import buckets


def _llm_result(input_tokens: int, output_tokens: int, llm_output: dict | None = None):
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, LLMResult

    msg = AIMessage(content="안녕", usage_metadata={
        "input_tokens": input_tokens, "output_tokens": output_tokens, "total_tokens": input_tokens + output_tokens})
    return LLMResult(generations=[[ChatGeneration(message=msg)]], llm_output=llm_output)


@pytest.mark.django_db
def test_callback_records_usage_from_langchain_response():
    """UsageRecordingCallback이 langchain 응답의 usage_metadata를 UsageContext 테넌트에 귀속한다."""
    from apps.usage.context import set_usage_context
    from apps.usage.instrument import UsageRecordingCallback

    tid = uuid.uuid4()
    set_usage_context(tid, "chat", session_id="s1")

    UsageRecordingCallback().on_llm_end(_llm_result(12, 8, {"model_name": "gpt-4o-mini-2024-07-18"}))

    [row] = buckets(tid)
    assert (row.call_type, row.model) == ("chat", "gpt-4o-mini")  # 날짜 꼬리표는 단가 표 이름으로
    assert (row.input_tokens, row.output_tokens, row.request_count) == (12, 8, 1)
    assert row.cost_usd > 0 and row.unpriced_requests == 0


@pytest.mark.django_db
def test_callback_noop_without_context():
    """UsageContext가 없으면(테넌트 미상) 기록하지 않는다(안전)."""
    from apps.usage.context import _current
    from apps.usage.instrument import UsageRecordingCallback

    _current.set(None)
    UsageRecordingCallback().on_llm_end(_llm_result(5, 1))

    assert not UsageBucket._base_manager.exists()


@pytest.mark.django_db
def test_record_embedding_usage_from_response():
    """OpenAI-호환 임베딩 응답의 usage를 embedding 사용량으로 기록(없으면 생략)."""
    tid = uuid.uuid4()
    record_embedding_usage({"usage": {"prompt_tokens": 42, "total_tokens": 42}}, tid, "text-embedding-3-small")
    record_embedding_usage({}, tid, "text-embedding-3-small")  # usage 없음 → 생략

    assert [(r.call_type, r.total_tokens, r.request_count) for r in buckets(tid)] == [("embedding", 42, 1)]


@pytest.mark.django_db
def test_tenant_usage_endpoint_shows_own_tokens_cost_and_unknown_models(client, tenant_with_key, tenant_admin_token):
    """자기 데이터만. 비용(총합·call_type별·일별)과 단가 모름 모델 목록(0원으로 치지 않는다)."""
    tenant, _ = tenant_with_key
    record_usage(tenant.id, "chat", "gpt-4o-mini", input_tokens=1000, output_tokens=200)  # 0.00027
    record_usage(tenant.id, "chat", "mystery-model", input_tokens=500)
    record_usage(tenant.id, "embedding", "text-embedding-3-small", input_tokens=7)  # 0.000001(올림)
    record_usage(uuid.uuid4(), "chat", "gpt-4o-mini", input_tokens=999)  # 다른 테넌트 — 보이면 안 됨

    data = client.get("/api/tenant/usage/", HTTP_AUTHORIZATION=f"Bearer {tenant_admin_token}").json()

    assert data["total_tokens"] == 1707
    assert data["cost_usd"] == "0.000271" and data["unpriced_models"] == ["mystery-model"]
    assert data["unpriced_requests"] == 1
    chat, embedding = data["by_call_type"]
    assert (chat["call_type"], chat["input_tokens"], chat["output_tokens"], chat["total_tokens"], chat["request_count"]) \
        == ("chat", 1500, 200, 1700, 2)
    assert chat["cost_usd"] == "0.000270" and chat["unpriced_models"] == ["mystery-model"]
    assert (embedding["call_type"], embedding["total_tokens"], embedding["unpriced_models"]) == ("embedding", 7, [])
    [day] = data["daily"]
    assert (day["total_tokens"], day["cost_usd"], day["has_unpriced"]) == (1707, "0.000271", True)


@pytest.mark.django_db
def test_tenant_usage_is_empty_before_any_call(client, tenant_with_key, tenant_admin_token):
    data = client.get("/api/tenant/usage/", HTTP_AUTHORIZATION=f"Bearer {tenant_admin_token}").json()

    assert (data["total_tokens"], data["cost_usd"], data["by_call_type"], data["daily"]) == (0, "0.000000", [], [])


@pytest.mark.django_db
def test_operator_usage_endpoint_lists_tenants_without_the_try_pool(client, tenant_with_key, operator_token):
    """전체 테넌트를 테넌트별로. 체험 비용 한도용 공용 버킷은 같은 호출의 두 번째 기록이라 빠진다."""
    from apps.tenants.try_session import record_turn_spend

    tenant, _ = tenant_with_key
    other = uuid.uuid4()
    record_usage(tenant.id, "chat", "gpt-4o-mini", input_tokens=1000, output_tokens=200)
    record_usage(other, "chat", "mystery-model", input_tokens=20)
    record_turn_spend([{"calls": [{"model": "gpt-4o-mini", "input_tokens": 9, "output_tokens": 9}]}])

    data = client.get("/api/operator/usage/", HTTP_AUTHORIZATION=f"Bearer {operator_token}").json()

    assert data["total_tokens"] == 1220
    assert data["cost_usd"] == "0.000270" and data["unpriced_models"] == ["mystery-model"]
    rows = {r["tenant_id"]: r for r in data["by_tenant"]}
    assert set(rows) == {str(tenant.id), str(other)}
    assert rows[str(tenant.id)]["tenant_name"] == tenant.name and rows[str(tenant.id)]["cost_usd"] == "0.000270"
    assert rows[str(other)]["cost_usd"] == "0.000000" and rows[str(other)]["unpriced_models"] == ["mystery-model"]
    assert data["daily"][0]["has_unpriced"] is True


@pytest.mark.django_db
def test_tenant_usage_requires_auth(client):
    """인증 없으면 401."""
    assert client.get("/api/tenant/usage/").status_code == 401


def test_langfuse_handler_none_without_env(monkeypatch):
    """LANGFUSE_* env 미설정이면 핸들러는 None(dev/test no-op)."""
    monkeypatch.delenv("LANGFUSE_PUBLIC_KEY", raising=False)
    monkeypatch.delenv("LANGFUSE_SECRET_KEY", raising=False)
    from apps.usage.langfuse_client import get_langfuse_handler, langfuse_enabled
    get_langfuse_handler.cache_clear()
    assert langfuse_enabled() is False
    assert get_langfuse_handler() is None


@pytest.mark.django_db
def test_usage_config_has_metadata_and_callback():
    """_usage_config은 UsageContext를 메타데이터로 싣고 우리 DB 콜백을 부착한다(Langfuse 없어도)."""
    from apps.agent.llm import _USAGE_CB, _usage_config
    from apps.usage.context import set_usage_context

    tid = uuid.uuid4()
    set_usage_context(tid, "chat", session_id="s1")
    cfg = _usage_config()
    assert _USAGE_CB in cfg["callbacks"]
    assert cfg["metadata"]["tenant_id"] == str(tid)
    assert cfg["metadata"]["call_type"] == "chat"
