"""가짜 LLM(fake-llm)의 답변(#565, #595) — 질문과 가장 겹치는 지식 문장을 답에 쓰고, 사람 연결은 구로 가리고, boolean 칸을 번호로 채우지 않는다.

fake-llm 은 실제 HTTP 서비스를 띄워 둔 채 부른다. 프롬프트 조립·스키마·문서 처리·흐름 실행기는 모두 실제 코드다.
"""
from __future__ import annotations

import json
import os
import re
import urllib.request

import pytest
from asgiref.sync import sync_to_async as adb
from django.conf import settings

from apps.agent.nodes import HITLResponse, PlainResponse, _assemble_lc_messages
from apps.flows.schema import AiClassifyConfig
from tests.by_app.flows.test_fake_llm_classify import _ask_fake
from tests.by_app.flows.test_flow_examples import _graph
from tests.by_app.flows.test_flow_http_tool import _path, _turn
from tests.by_app.agent.test_llm_usage_wire import real_llm_boundary  # noqa: F401 — 챗 LLM 경계를 실제 코드로 되돌리는 픽스처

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


@pytest.mark.parametrize("question", [
    "상담원 연결해 주세요", "사람과 이야기하고 싶어요", "직원분과 직접 이야기하고 싶어요", "담당자 불러주세요", "사람이랑 통화할래요",
])
def test_each_human_word_hands_off_in_the_answer_and_in_classification(question):
    assert _answer(question)["needs_hitl"] is True
    assert _ask_fake(question)["label"] == "사람요청"


@pytest.mark.parametrize("question", ["몇 사람까지 예약되나요?", "사람이 많이 오나요?", "한 사람당 얼마예요?"])
def test_an_ordinary_question_with_the_word_person_does_not_hand_off(question):
    assert _answer(question)["needs_hitl"] is False
    assert _ask_fake(question)["label"] != "사람요청"


def test_the_answer_quotes_the_sentence_that_overlaps_the_question_most():
    chunks = ["택배사 문의는 평일 오전에 받습니다. 배송비는 3,000원이고 5만원 이상 구매하면 무료입니다. 반품은 7일 안에 됩니다."]

    assert "배송비는 3,000원" in _answer("배송비 얼마예요?", chunks=chunks)["response"]
    assert "택배사 문의" in _answer("오늘 날씨 어때요?", chunks=chunks)["response"]  # 겹치는 문장이 없으면 첫 문장


def test_overlap_ties_go_to_the_earlier_sentence():
    chunks = ["환불은 영업일 3일 걸립니다.", "교환은 영업일 3일 걸립니다."]

    assert "환불" in _answer("영업일 며칠 걸리나요?", chunks=chunks)["response"]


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


def _upload(tenant, name: str, text: str) -> None:
    """관리 화면 업로드와 같은 문서 처리(추출·임베딩·그래프 저장)를 그 자리에서 돈다."""
    from apps.rag.models import Document
    from apps.rag.tasks import ingest_document

    doc = Document.objects.create(tenant_id=tenant.id, name=name, mime_type="text/plain")
    media = os.path.join(settings.MEDIA_ROOT, "documents")
    os.makedirs(media, exist_ok=True)
    with open(os.path.join(media, str(doc.id)), "w", encoding="utf-8") as f:
        f.write(text)
    ingest_document.apply(args=(str(doc.id), str(tenant.id), "text/plain"), throw=True)


@pytest.mark.django_db(transaction=True)
async def test_an_uploaded_documents_sentence_reaches_the_visitor_answer(tenant_with_key, real_llm_boundary):
    """문서를 올린 쇼핑몰 흐름: 분류 → 정책 찾기 → 답변이 문서 문장을 말한다."""
    tenant, _ = tenant_with_key
    await adb(_upload)(tenant, "안내.txt", DOCUMENT)
    result, _ = await _turn(tenant, _graph("shop_support"), "배송은 얼마나 걸리나요?")
    assert "policy_answer" in _path(result)
    assert "배송은 결제 후 3영업일 안에 도착합니다." in str(result["assistant_response"])

    handed, _ = await _turn(tenant, _graph("shop_support"), "직원분과 이야기하고 싶어요")
    assert "handoff" in _path(handed) and "policy_answer" not in _path(handed)


@pytest.mark.django_db(transaction=True)
async def test_a_trial_template_document_answers_with_the_sentence_that_fits_the_question(tenant_with_key, real_llm_boundary):
    """체험 템플릿(쇼핑몰)의 지식이 검색되면 고정 답이 아니라 질문과 겹치는 문서 문장으로 답한다(#595)."""
    from apps.flows.example_seed import seed_example_knowledge

    tenant, _ = tenant_with_key
    await adb(seed_example_knowledge)(tenant.id, "shop_support")

    result, _ = await _turn(tenant, _graph("shop_support"), "도서산간 배송은 얼마나 더 걸리나요?")

    assert "policy_answer" in _path(result)
    reply = str(result["assistant_response"])
    assert "도서산간 지역은 하루에서 이틀 더 걸릴 수 있습니다." in reply
    assert "말씀 확인했어요" not in reply


# ── FAQ(질문/답) 자료는 질문이 아니라 답을 말한다(#645) ─────────────────────────

FAQ = ("질문: 배송비는 얼마인가요?\n답변: 배송비는 3200원이며 5만원 이상 주문하면 무료입니다.\n"
       "질문: 교환은 되나요?\n답변: 네, 7일 안에 가능합니다.")


@pytest.mark.parametrize("chunks", [
    ["질문: 배송비는 얼마인가요? 답변: 배송비는 3200원이며 5만원 이상 주문하면 무료입니다."],
    ["질문: 배송비는 얼마인가요?", "답변: 배송비는 3200원이며 5만원 이상 주문하면 무료입니다."],
    ["Q. 배송비는 얼마인가요? A. 배송비는 3200원이며 5만원 이상 주문하면 무료입니다."],
])
def test_a_faq_answer_is_quoted_instead_of_the_question(chunks):
    reply = _answer("배송비는 얼마인가요?", chunks=chunks)["response"]

    assert reply == "안내드립니다. 배송비는 3200원이며 5만원 이상 주문하면 무료입니다."


def test_the_question_before_an_answer_picks_it_even_without_shared_words():
    chunks = ["배송 안내", "질문: 배송비는 얼마인가요? 답변: 3200원입니다.", "질문: 교환은 되나요? 답변: 네, 7일 안에 가능합니다."]

    assert _answer("교환은 되나요?", chunks=chunks)["response"] == "안내드립니다. 네, 7일 안에 가능합니다."


@pytest.mark.django_db(transaction=True)
async def test_an_uploaded_faq_answers_the_visitors_same_question_with_the_amounts(tenant_with_key, real_llm_boundary):
    """업로드 → 배포한 기본 흐름(지식 검색 → AI 답변): 같은 질문에 문서의 금액을 답한다(#645)."""
    from apps.flows.defaults import DEFAULT_FLOW

    tenant, _ = tenant_with_key
    await adb(_upload)(tenant, "자주 묻는 질문.txt", FAQ)

    for question, answer in (("배송비는 얼마인가요?", "배송비는 3200원이며 5만원 이상 주문하면 무료입니다."),
                             ("교환은 되나요?", "네, 7일 안에 가능합니다.")):
        result, _ = await _turn(tenant, DEFAULT_FLOW, question)
        assert str(result["assistant_response"]) == f"안내드립니다. {answer}"


@pytest.mark.django_db(transaction=True)
async def test_a_seeded_library_answers_the_trial_templates_delivery_question(real_llm_boundary):
    """템플릿 도서관 적재(``seed_library``) → 체험 조직 → 템플릿 흐름: 도서관 문서의 문장을 답하고 없는 금액은 만들지 않는다(#645)."""
    from apps.flows.example_catalog import EXAMPLES
    from apps.tenants import try_tenant
    from apps.tenants.models import Tenant

    def _seed_and_create():
        try_tenant.seed_library(["shop_support"])
        return Tenant.objects.get(pk=try_tenant.create_try_tenant("shop_support").tenant_id)

    tenant = await adb(_seed_and_create)()
    result, _ = await _turn(tenant, _graph("shop_support"), "배송 기간은 얼마나 걸리나요?")

    assert "policy_answer" in _path(result)
    reply = str(result["assistant_response"]).removeprefix("안내드립니다. ")
    delivery = next(d.text for d in EXAMPLES["shop_support"].docs if d.name == "배송 안내")
    assert reply in delivery and reply.endswith("."), reply  # 제목·질문이 아니라 「배송 안내」 문서의 문장
    assert not re.search(r"[0-9]\s*원|만원", reply)  # 없는 금액을 만들지 않는다
