"""가짜 LLM(fake-llm)의 답변(#565) — 지식 조각을 답에 쓰고, 사람 연결 낱말을 넓히고, boolean 칸을 번호로 채우지 않는다.

fake-llm 은 실제 HTTP 서비스를 띄워 둔 채 부른다. 프롬프트 조립·스키마·문서 처리·흐름 실행기는 모두 실제 코드다.
"""
from __future__ import annotations

import json
import os
import urllib.request

import pytest
from asgiref.sync import sync_to_async as adb
from django.conf import settings

from apps.agent.nodes import HITLResponse, PlainResponse, _assemble_lc_messages
from apps.flows.schema import AiClassifyConfig
from tests.test_fake_llm_classify import _ask_fake
from tests.test_flow_examples import _graph
from tests.test_flow_http_tool import _path, _turn
from tests.test_llm_usage_wire import real_llm_boundary  # noqa: F401 — 챗 LLM 경계를 실제 코드로 되돌리는 픽스처

DOCUMENT = "배송은 결제 후 3영업일 안에 도착합니다.\n반품은 상품을 받은 날부터 7일 안에 신청할 수 있습니다.\n문의는 직원이 평일에 확인합니다."


def _answer(question: str, *, chunks: list[str] | None = None, schema: type = HITLResponse, notice: str = "") -> dict:
    """실제 답변 프롬프트·스키마를 fake-llm HTTP 로 보내 받은 구조화 출력."""
    state = {"system_prompt": "당신은 상담원 안내를 돕는 직원입니다.", "user_message": question,
             "rag_chunks": chunks or [], "operational_notice": notice}
    messages = [{"role": "system" if m.type == "system" else "user", "content": m.content}
                for m in _assemble_lc_messages(state)]
    body = {"model": "fake-llm", "messages": messages, "response_format": {
        "type": "json_schema", "json_schema": {"name": schema.__name__, "schema": schema.model_json_schema()}}}
    req = urllib.request.Request(
        os.environ["OPEN_ROUTER_BASE_URL"] + "/chat/completions", data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer fake"})
    with urllib.request.urlopen(req) as resp:
        return json.loads(json.loads(resp.read())["choices"][0]["message"]["content"])


def test_the_answer_quotes_the_first_sentence_of_the_first_knowledge_chunk():
    chunks = ["배송.txt: Source document: 배송.txt", "배송.txt —mentions→ 배송은 3영업일 걸립니다.",
              "배송은 3영업일 걸립니다. 도서 지역은 더 걸립니다.", "반품은 7일 안에 됩니다."]
    reply = _answer("배송은 얼마나 걸리나요?", chunks=chunks)["response"]
    assert "배송은 3영업일 걸립니다." in reply
    assert "도서 지역" not in reply and "mentions" not in reply and "Source document" not in reply


def test_without_knowledge_the_fixed_reply_differs_from_the_widget_welcome():
    from apps.tenants.onboarding import DEFAULT_WELCOME_MESSAGE

    reply = _answer("안녕하세요.")["response"]
    assert reply and "무엇을 도와드릴까요" not in reply and reply != DEFAULT_WELCOME_MESSAGE


@pytest.mark.parametrize("question", ["상담원 연결해 주세요", "사람과 이야기하고 싶어요", "직원분과 직접 이야기하고 싶어요"])
def test_each_human_word_hands_off_in_the_answer_and_in_classification(question):
    assert _answer(question)["needs_hitl"] is True
    assert _ask_fake(question)["label"] == "사람요청"


def test_words_inside_knowledge_or_server_notices_do_not_hand_off():
    notice = "[운영 안내] 지금은 상담원 연결 가능 시간이 아닙니다. 현재는 AI가 답변합니다."
    out = _answer("배송은 언제 오나요?", chunks=["문의는 직원이 평일에 확인합니다."], notice=notice)
    assert out["needs_hitl"] is False and out["response"]
    assert _answer("배송은 언제 오나요?", notice=notice)["needs_hitl"] is False


def test_a_step_that_cannot_hand_off_still_answers_a_human_word():
    assert _answer("직원 있나요?", schema=PlainResponse)["response"]


def test_a_boolean_field_before_a_string_field_stays_null():
    config = AiClassifyConfig(labels=["문의"], fields=[
        {"name": "done", "type": "boolean", "description": "다 모였으면 true"},
        {"name": "memo", "type": "string", "description": "메모"},
        {"name": "count", "type": "number", "description": "개수"}])
    assert _ask_fake("접수 998877 건이요", config)["fields"] == {"done": None, "memo": "998877", "count": 998877}


@pytest.mark.django_db(transaction=True)
async def test_an_uploaded_documents_sentence_reaches_the_visitor_answer(tenant_with_key, real_llm_boundary):
    """문서를 올린 쇼핑몰 흐름: 분류 → 정책 찾기 → 답변이 문서 문장을 말한다."""
    from apps.rag.models import Document
    from apps.rag.tasks import ingest_document

    tenant, _ = tenant_with_key

    def _upload():
        doc = Document.objects.create(tenant_id=tenant.id, name="안내.txt", mime_type="text/plain")
        media = os.path.join(settings.MEDIA_ROOT, "documents")
        os.makedirs(media, exist_ok=True)
        with open(os.path.join(media, str(doc.id)), "w", encoding="utf-8") as f:
            f.write(DOCUMENT)
        ingest_document.apply(args=(str(doc.id), str(tenant.id), "text/plain"), throw=True)

    await adb(_upload)()
    result, _ = await _turn(tenant, _graph("shop_support"), "배송은 얼마나 걸리나요?")
    assert "policy_answer" in _path(result)
    assert "배송은 결제 후 3영업일 안에 도착합니다." in str(result["assistant_response"])

    handed, _ = await _turn(tenant, _graph("shop_support"), "직원분과 이야기하고 싶어요")
    assert "handoff" in _path(handed) and "policy_answer" not in _path(handed)
