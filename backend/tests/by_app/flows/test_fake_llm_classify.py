"""가짜 LLM(fake-llm)의 「의도 분류」 구조화 출력(#513).

fake-llm 은 비결정적인 외부 모델 경계를 대신하는 결정적 HTTP 서비스다 — 그 서비스는 실제로 띄워 두고 우리 코드(분류 프롬프트·스키마·
LLM 경계·흐름 실행기)는 실제로 돈다. 가짜가 ``ClassifyResult`` 를 몰라 늘 사람 넘김으로 가던 탓에 지식 검색 길을 한 번도 밟지 못했다.
"""
from __future__ import annotations

import json
import os
import urllib.request

import pytest

from apps.flows.classify import RESULT_SCHEMA_NAME, build_messages, result_schema
from apps.flows.schema import AiClassifyConfig
from tests.by_app.flows.test_flow_examples import _graph
from tests.by_app.flows.test_flow_http_tool import _path, _turn
from tests.by_app.agent.test_llm_usage_wire import real_llm_boundary  # noqa: F401 — 챗 LLM 경계를 실제 코드로 되돌리는 픽스처


def _classify_config() -> AiClassifyConfig:
    node = next(n for n in _graph("shop_support")["nodes"] if n["id"] == "classify")
    return AiClassifyConfig(**node["config"])


def _ask_fake(message: str, config: AiClassifyConfig | None = None, history: list[dict[str, str]] | None = None) -> dict:
    """실제 분류 프롬프트·스키마를 fake-llm HTTP 로 보내 받은 구조화 출력(JSON)."""
    config = config or _classify_config()
    schema = result_schema(config)
    messages = [{"role": "system" if m.type == "system" else "user", "content": m.content}
                for m in build_messages(config, history or [], message)]
    body = {
        "model": "fake-llm",
        "messages": messages,
        "response_format": {"type": "json_schema", "json_schema": {"name": RESULT_SCHEMA_NAME, "schema": schema.model_json_schema()}},
    }
    req = urllib.request.Request(
        os.environ["OPEN_ROUTER_BASE_URL"] + "/chat/completions", data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer fake"})
    with urllib.request.urlopen(req) as resp:
        content = json.loads(resp.read())["choices"][0]["message"]["content"]
    schema.model_validate_json(content)  # 우리 스키마가 그대로 받아들이는 모양이어야 한다
    return json.loads(content)


def test_a_faq_question_gets_the_label_that_is_neither_human_nor_order():
    out = _ask_fake("배송비는 얼마인가요?")
    assert out["label"] == "반품문의" and out["confidence"] == 0.9
    assert out["fields"] == {"order_no": None}


def test_a_shop_order_number_fills_the_string_field_as_text():
    out = _ask_fake("주문 12345678 어디쯤인가요?")
    assert out["label"] == "주문조회" and out["fields"] == {"order_no": "12345678"}


def test_string_field_without_a_number_hint_still_takes_the_number_but_only_one_field_does():
    config = AiClassifyConfig(labels=["문의"], fields=[
        {"name": "memo", "type": "string", "description": "메모"},
        {"name": "ticket_no", "type": "string", "description": "접수 번호"}])
    assert _ask_fake("접수 998877 건이요", config)["fields"] == {"memo": None, "ticket_no": "998877"}
    only_memo = AiClassifyConfig(labels=["문의"], fields=[{"name": "memo", "type": "string", "description": "메모"}])
    assert _ask_fake("접수 998877 건이요", only_memo)["fields"] == {"memo": "998877"}
    assert _ask_fake("그냥 궁금해서요", config)["fields"] == {"memo": None, "ticket_no": None}


def test_home_general_question_gets_the_other_label_not_the_project_one():
    home = AiClassifyConfig(**next(n for n in _graph("sandcorp_home")["nodes"] if n["id"] == "classify")["config"])
    assert _ask_fake("회사 소개해 주세요", home)["label"] == "기타"
    assert _ask_fake("문의 방법이 어떻게 되나요?", home)["label"] == "문의방법"


def test_academy_level_test_is_reachable_by_its_own_word():
    academy = AiClassifyConfig(**next(n for n in _graph("academy_reservation")["nodes"] if n["id"] == "classify")["config"])
    assert _ask_fake("레벨 테스트 받고 싶어요", academy)["label"] == "레벨테스트"


def test_asking_for_an_agent_gets_the_human_label_even_if_an_earlier_turn_had_digits():
    history = [{"role": "user", "content": "주문번호 123456 이요"}]
    assert _ask_fake("상담원 연결해 주세요", history=history)["label"] == "사람요청"


def test_a_visitor_number_of_4_to_12_digits_gets_the_order_label():
    assert _ask_fake("제 주문번호는 1234567 입니다")["label"] == "주문조회"
    assert _ask_fake("3일 걸렸어요")["label"] == "반품문의"  # 3자리는 주문번호가 아니다


def test_label_marker_picks_the_label_directly():
    assert _ask_fake("[[label:주문조회]] 아무 말")["label"] == "주문조회"
    assert _ask_fake("[[label:없는라벨]] 안녕")["label"] == "반품문의"  # 목록에 없으면 규칙대로


def test_number_fields_take_the_number_in_the_message_and_other_fields_stay_null():
    config = AiClassifyConfig(labels=["문의", "기타"], fields=[
        {"name": "qty", "type": "number", "description": "수량"}, {"name": "memo", "type": "string", "description": "메모"}])
    assert _ask_fake("7개 주세요", config)["fields"] == {"qty": 7.0, "memo": None}
    assert _ask_fake("그냥 궁금해서요", config)["fields"] == {"qty": None, "memo": None}


def test_fields_only_config_has_no_label_and_labels_only_config_has_no_fields():
    only_fields = AiClassifyConfig(fields=[{"name": "qty", "type": "number", "description": "수량"}])
    assert "label" not in _ask_fake("2개", only_fields)
    only_labels = AiClassifyConfig(labels=["가", "나"])
    out = _ask_fake("안녕", only_labels)
    assert out["label"] == "나" and "fields" not in out  # 「기타」가 없으면 사람·주문이 아닌 마지막 라벨


@pytest.mark.django_db(transaction=True)
async def test_shop_faq_question_runs_the_knowledge_search_and_an_agent_request_hands_off(tenant_with_key, real_llm_boundary):  # noqa: F811
    tenant, _ = tenant_with_key

    result, _ = await _turn(tenant, _graph("shop_support"), "배송비는 얼마인가요?")
    assert _path(result) == ["start", "classify", "route", "policy", "policy_answer"]
    assert result["trace"][3]["kind"] == "knowledge_search"

    result, _ = await _turn(tenant, _graph("shop_support"), "상담원 연결해 주세요")
    assert _path(result) == ["start", "classify", "route", "handoff"]
