"""E2E용 결정적 Fake LLM (OpenAI Chat Completions 호환).

실제 추론 없이 규칙 기반으로 응답한다. E2E 스택에서 비결정적인 qwen 대신 사용해
HITL/chat 단언을 결정적으로 만든다. 절대 외부 호출을 하지 않는다.

판정 규칙:
- **방문자가 한 말**에 사람 연결을 청하는 말(``사람(과|이랑|하고|한테)``·``직원``·``상담원``·``담당자`` — 「몇 사람까지」 같은 보통 질문은 아니다,
  ``FAKE_LLM_HITL_KEYWORD`` 에 쉼표로 낱말을 주면 그것으로 덮는다)이 있으면 needs_hitl=true.
  스키마에 ``needs_hitl`` 칸이 없으면(사람 넘김을 쓸 수 없는 단계) 넘기지 않고 평소처럼 답한다.
- 방문자가 한 말 = 마지막 user 메시지에서 서버가 앞에 붙인 것(운영 안내·비신뢰 데이터 구역)을 뺀 글. system 프롬프트와 지식 조각은
  판정에서 제외한다(상담원 안내문·「직원」이 든 문서가 포함될 수 있으므로).
- 답: 프롬프트에 ``### Knowledge Base`` 구역이 있으면 지식 조각들의 문장 가운데 **방문자 말과 낱말이 가장 많이 겹치는** 문장(앞
  ``SNIPPET_CHARS``자)을 넣어 답한다 — 겹침이 같으면 앞 문장, 겹치는 문장이 없으면 첫 조각의 첫 문장. 문서 이름만 든
  대표 조각(``Source document:``)과 관계 줄(``A —설명→ B``)은 건너뛴다. 구역이 없으면 고정 답(위젯 환영 인사와 다른 문장).
  FAQ 의 질문(``?`` 로 끝나거나 ``질문:``·``Q.`` 로 시작)은 답으로 말하지 않는다 — 바로 뒤 문장의 겹침에 보태고, 답에서는
  ``답변:``·``A.`` 머리를 뗀다(#645).
- 지식 그래프 추출(``GraphExtraction``): 고정 Entity 둘에 더해 문서 글의 문장(앞 ``FACT_LIMIT``개)을 그대로 Entity 이름으로 낸다 —
  지식 검색이 올린 문서의 문장을 조각으로 돌려주게 된다(#565). 질문은 바로 뒤 답과 한 Entity 로 묶고, 제목 줄(문장 부호·숫자
  없는 짧은 줄)과 답 없는 질문은 내지 않는다(#645).

시험용 마커(마지막 사용자 메시지 안, #239):
- ``[[delay:N]]`` — 응답 전에 N초(최대 10) 기다린다. 시험 대화 노드 이벤트가 턴 도중에 실시간으로 나가는지
  네트워크 수준에서 보려는 것이다. 서버가 스레드라 다른 요청은 막지 않는다.
- ``[[fail]]`` — 400 오류를 돌려준다(재시도 없는 클라이언트 오류). 노드 예외 → ``node_error`` 시험용.

의도 분류(``ClassifyResult``, #513): 요청 system 의 「## 분류 라벨」·「## 추출 필드」를 읽어 결정적으로 고른다. 분류 대상은 user 메시지의
「## 분류·추출할 마지막 방문자 메시지」 블록이다(앞선 대화는 보지 않는다). 확신도는 0.9.
- ``[[label:이름]]`` 마커가 있고 그 이름이 라벨 목록에 있으면 그 라벨.
- 말에 사람 연결 낱말(위 목록)이 있으면 「사람」이 든 라벨.
- 말에 라벨 이름 낱말 규칙(``_LABEL_WORDS``: 「문의 방법」→문의방법, 「레벨테스트」→레벨테스트)이 있으면 그 이름이 든 라벨.
- 말에 4~12자리 숫자가 있으면 「주문」이 든 라벨.
- 그 밖에는 「기타」가 든 라벨 → 없으면 사람·주문이 든 라벨이 아닌 마지막 라벨 → 없으면 첫 라벨. 해당 라벨이 없으면 다음 규칙으로 넘어간다.
- 「## 추출 필드」: number 필드는 말 속 첫 숫자(없으면 null). string 필드는 말 속 4~12자리 숫자를 문자열로 채운다 — 이름·설명에
  「번호」·「no」·「number」가 든 필드가 먼저고, 그런 필드가 없으면 첫 string 필드 하나만. 숫자가 없으면 null. boolean 등 나머지는 null.

임베딩(#260): ``POST /v1/embeddings``(OpenAI 호환)와 ``GET /api/tags``(ollama 모델 목록 흉내)도 준다.
- 벡터는 입력 글에서만 정해진다(같은 글 → 같은 1024차원 L2 정규화 벡터). 낱말·글자 2-gram을 해시해 주머니 모양으로 더하므로
  낱말이 많이 겹치는 글끼리 더 가깝다 — 실제 의미 임베딩은 아니다. 실제 bge-m3는 ``real_embedding`` 마커 시험이 맡는다.
- ``[[delay:N]]`` 마커는 여기서도 먹는다(임베딩 응답을 N초 늦춘다). 벡터 계산에는 마커를 뺀 글을 쓴다.

응답 형식:
- 요청 response_format.type == "json_schema" (langchain with_structured_output) →
  스키마 JSON을 message.content 문자열로 반환.
- 그 외(일반 .invoke) → message.content에 카난 텍스트(기본 빈 facts "{}").
"""
import hashlib
import json
import math
import os
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

def _human_agent_pattern() -> re.Pattern:
    """사람 연결을 청하는 말. 「사람」 낱말 하나가 아니라 「사람과·사람이랑…」 같은 구와 직원·상담원·담당자 — 「몇 사람까지」 같은
    보통 질문은 넘기지 않는다. ``FAKE_LLM_HITL_KEYWORD`` 에 쉼표로 낱말을 주면 그 낱말들로 바꾼다."""
    custom = [k.strip() for k in os.environ.get("FAKE_LLM_HITL_KEYWORD", "").split(",") if k.strip()]
    if custom:
        return re.compile("|".join(re.escape(k) for k in custom))
    return re.compile(r"사람(?:과|이랑|하고|한테)|직원|상담원|담당자")


HUMAN_AGENT_PATTERN = _human_agent_pattern()
NORMAL_REPLY = os.environ.get("FAKE_LLM_NORMAL_REPLY", "네, 말씀 확인했어요. 궁금한 점을 조금 더 알려 주세요.")
KNOWLEDGE_REPLY = "안내드립니다. {snippet}"
SNIPPET_CHARS = 200
FACT_LIMIT = 12
FACT_CHARS = 200
_UNTRUSTED_END = "UNTRUSTED_DATA>>>"
_OPERATIONAL_NOTICE = re.compile(r"\A\[운영 안내\][^\n]*\n\n")
_KNOWLEDGE_SECTION = re.compile(r"^### Knowledge Base\n(.*?)(?=^UNTRUSTED_DATA>>>|^### |\Z)", re.DOTALL | re.MULTILINE)
_SENTENCE_END = re.compile(r"(?<=[.!?。])\s+|\n+")
_DOCUMENT_TEXT = "Document text:\n"
_QUESTION_LABEL = re.compile(r"\A(?:질문|Q)\s*[:：.)]")
_ANSWER_LABEL = re.compile(r"\A(?:답변|답|A)\s*[:：.)]\s*")
_LONE_LABEL = re.compile(r"\A(?:질문|답변|답|Q|A)\s*[.)]\Z")  # 문장 나누기가 「Q.」만 떼어 놓은 것
_HEADING = re.compile(r"\A[^.!?。:：0-9]{1,12}\Z")
_WORD = re.compile(r"[0-9A-Za-z가-힣]+")
_PARTICLES = "은는이가을를에의도로과와요나예"  # 낱말 끝의 조사·어미 한 글자씩 — 「배송은」→「배송」, 「걸리나요」→「걸리」


def _last_user_message(messages):
    texts = [m.get("content", "") for m in messages if m.get("role") == "user"]
    return texts[-1] if texts else ""


def _asks_for_human(text: str) -> bool:
    return HUMAN_AGENT_PATTERN.search(text) is not None


def _visitor_text(content: str) -> str:
    """마지막 user 메시지에서 방문자가 한 말만 — 서버가 앞에 붙인 운영 안내·비신뢰 데이터 구역을 뺀다."""
    if _UNTRUSTED_END in content:
        return content.rsplit(_UNTRUSTED_END, 1)[1].strip()
    return _OPERATIONAL_NOTICE.sub("", content)


def _stems(text: str) -> set[str]:
    """글 속 낱말의 어간(끝 조사를 벗긴 두 글자 이상 낱말). 질문과 지식 문장의 겹침을 세는 데 쓴다."""
    stems = set()
    for word in _WORD.findall(text):
        while len(word) > 2 and word[-1] in _PARTICLES:
            word = word[:-1]
        if len(word) >= 2:
            stems.add(word)
    return stems


def _sentences(text: str):
    label = ""
    for sentence in _SENTENCE_END.split(text):
        sentence = sentence.strip()
        if _LONE_LABEL.match(sentence):
            label = f"{sentence} "
        elif sentence:
            yield label + sentence
            label = ""


def _answer_units(text: str):
    """글의 문장을 (바로 앞 질문 또는 "", 문장)으로. 질문 자체는 문장으로 내지 않는다."""
    asked = ""
    for sentence in _sentences(text):
        if sentence.endswith(("?", "？")) or _QUESTION_LABEL.match(sentence):
            asked = sentence
            continue
        yield asked, sentence
        asked = ""


def _knowledge_snippet(messages: list, question: str = "") -> str:
    """system·마지막 user 의 「### Knowledge Base」 구역 지식 조각들 가운데 질문과 가장 많이 겹치는 문장. 없으면 "".

    겹침 = 질문 어간이 문장(과 바로 앞 FAQ 질문)에 든 것들의 글자 수 합(긴 낱말이 더 알려 준다). 같으면 앞 문장 — 결정적이다.
    겹치는 문장이 하나도 없으면 첫 조각의 첫 문장이다.
    """
    stems = _stems(question)
    system = [m.get("content", "") for m in messages if m.get("role") == "system"]
    best, best_score = "", -1
    for content in [*system, _last_user_message(messages)]:
        section = _KNOWLEDGE_SECTION.search(content) if isinstance(content, str) else None
        if not section:
            continue
        for chunk in section.group(1).split("\n\n"):
            chunk = chunk.strip()
            if not chunk or "Source document:" in chunk or ("—" in chunk and "→" in chunk):
                continue
            for asked, sentence in _answer_units(chunk):
                score = sum(len(stem) for stem in stems if stem in f"{asked} {sentence}")
                if score > best_score:
                    best, best_score = _ANSWER_LABEL.sub("", sentence), score
        if best:
            break
    return best[:SNIPPET_CHARS]


def _document_facts(messages: list) -> list[str]:
    """추출 프롬프트의 문서 글 → 문장 목록(중복 없이 앞 ``FACT_LIMIT``개, 너무 짧은 줄은 뺀다)."""
    prompt = _last_user_message(messages)
    if not isinstance(prompt, str) or _DOCUMENT_TEXT not in prompt:
        return []
    facts = (
        f"{asked[:FACT_CHARS]} {sentence[:FACT_CHARS]}".strip()
        for asked, sentence in _answer_units(prompt.split(_DOCUMENT_TEXT, 1)[1])
        if asked or (len(sentence) >= 5 and not _HEADING.match(sentence))
    )
    return list(dict.fromkeys(facts))[:FACT_LIMIT]


DELAY_MARKER = re.compile(r"\[\[delay:(\d+(?:\.\d+)?)\]\]")
FAIL_MARKER = "[[fail]]"
MAX_DELAY_SECONDS = 10.0


def _marker_text(body: dict) -> str:
    content = _last_user_message(body.get("messages", []) or [])
    return content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)


_GLOBAL_KEYWORDS = ("공통", "전체", "요약", "전반", "모든 문서")

CLASSIFY_SCHEMA = "ClassifyResult"
_CLASSIFY_TARGET = re.compile(r"## 분류·추출할 마지막 방문자 메시지\n<<<DATA\n(.*?)\nDATA>>>", re.DOTALL)
_LABEL_MARKER = re.compile(r"\[\[label:([^\]]+)\]\]")
_ORDER_NO = re.compile(r"(?<!\d)\d{4,12}(?!\d)")
_FIELD_LINE = re.compile(r"^- (\S+) \((\w+)\):(.*)")
_NUMBER_HINT = re.compile(r"번호|(?:^|[_\s-])no(?:$|[_\s-])|number", re.IGNORECASE)
# 말에 이 구절이 있으면 그 이름이 든 라벨(마커 없이도 이 갈래에 닿게 한다 — 시험 예제용 몇 개).
_LABEL_WORDS = (
    ("문의방법", ("문의 방법", "문의방법", "연락 방법", "어떻게 문의", "견적 요청")),
    ("레벨테스트", ("레벨테스트", "레벨 테스트")),
)


def _default_label(labels: list[str]) -> str:
    """분류 규칙이 닿지 않은 말의 라벨 — 「기타」→ 사람·주문이 아닌 마지막 라벨 → 첫 라벨."""
    other = next((x for x in labels if "기타" in x), None)
    if other:
        return other
    plain = [x for x in labels if "사람" not in x and "주문" not in x]
    return plain[-1] if plain else labels[0]


def _extract_fields(fields: list[tuple[str, str, str]], text: str) -> dict:
    digits = re.search(r"\d+", text)
    order_no = _ORDER_NO.search(text)
    strings = [f for f in fields if f[1] == "string"]
    # 번호 힌트가 있는 string 필드가 먼저, 없으면 첫 string 필드 하나가 말 속 번호를 받는다.
    target = next((f[0] for f in strings if _NUMBER_HINT.search(f"{f[0]} {f[2]}")), strings[0][0] if strings else None)
    out: dict = {}
    for name, kind, _ in fields:
        if kind == "number":
            out[name] = int(digits.group()) if digits else None
        elif kind == "string":
            out[name] = order_no.group() if name == target and order_no else None
        else:
            out[name] = None
    return out


def _section_lines(system: str, title: str) -> list[str]:
    """system 프롬프트의 ``## title`` 섹션 줄들(다음 빈 줄·섹션 전까지)."""
    lines = system.split("\n")
    if f"## {title}" not in lines:
        return []
    out = []
    for line in lines[lines.index(f"## {title}") + 1:]:
        if not line.strip() or line.startswith("## "):
            break
        out.append(line)
    return out


def classify_result(messages: list) -> dict:
    """「의도 분류」 구조화 출력(#513) — 규칙은 모듈 머리 docstring."""
    system = next((m.get("content", "") for m in messages if m.get("role") == "system"), "")
    system = system if isinstance(system, str) else ""
    last_user = _last_user_message(messages)
    last_user = last_user if isinstance(last_user, str) else ""
    target = _CLASSIFY_TARGET.search(last_user)
    text = target.group(1) if target else last_user

    labels = [line[2:].strip() for line in _section_lines(system, "분류 라벨") if line.startswith("- ")]
    fields = [m.groups() for m in map(_FIELD_LINE.match, _section_lines(system, "추출 필드")) if m]  # (이름, 종류, 설명)

    result: dict = {}
    if labels:
        marker = _LABEL_MARKER.search(text)
        label = None
        if marker and marker.group(1).strip() in labels:
            label = marker.group(1).strip()
        elif _asks_for_human(text):
            label = next((x for x in labels if "사람" in x), None)
        if label is None:
            for name, phrases in _LABEL_WORDS:
                if any(p in text for p in phrases):
                    label = next((x for x in labels if name in x), None)
                    if label:
                        break
        if label is None and _ORDER_NO.search(text):
            label = next((x for x in labels if "주문" in x), None)
        result["label"] = label or _default_label(labels)
    if fields:
        result["fields"] = _extract_fields(fields, text)
    result["confidence"] = 0.9
    return result


def build_completion(body: dict) -> dict:
    """OpenAI chat.completions 요청 dict → 응답 dict (결정적)."""
    messages = body.get("messages", []) or []
    last_user = _last_user_message(messages)

    response_format = body.get("response_format") or {}
    is_structured = response_format.get("type") == "json_schema"
    schema_name = ""
    if is_structured:
        schema_name = (response_format.get("json_schema") or {}).get("name", "")

    if schema_name == "GraphExtraction":
        # GraphRAG Entity/관계 추출 — 결정적 그래프
        content = json.dumps(
            {
                "entities": [
                    {"name": "FOOTSWITCH", "type": "feature", "description": "a footswitch"},
                    {"name": "EXPRESSION_PEDAL", "type": "feature", "description": "a pedal"},
                    *({"name": fact, "type": "fact", "description": ""} for fact in _document_facts(messages)),
                ],
                "relations": [
                    {"source": "FOOTSWITCH", "target": "EXPRESSION_PEDAL", "description": "paired with"},
                ],
            },
            ensure_ascii=False,
        )
    elif schema_name == "SearchRoute":
        scope = "global" if any(k in (last_user or "") for k in _GLOBAL_KEYWORDS) else "local"
        content = json.dumps({"search_scope": scope})
    elif schema_name == CLASSIFY_SCHEMA:
        content = json.dumps(classify_result(messages), ensure_ascii=False)
    elif is_structured:
        properties = ((response_format.get("json_schema") or {}).get("schema") or {}).get("properties")
        can_hand_off = properties is None or "needs_hitl" in properties
        visitor = _visitor_text(last_user) if isinstance(last_user, str) else ""
        needs_hitl = can_hand_off and _asks_for_human(visitor)
        snippet = _knowledge_snippet(messages, visitor)
        reply = KNOWLEDGE_REPLY.format(snippet=snippet) if snippet else NORMAL_REPLY
        content = json.dumps(
            {
                "response": "" if needs_hitl else reply,
                "needs_hitl": needs_hitl,
                "hitl_reason": "상담원 요청" if needs_hitl else "",
            },
            ensure_ascii=False,
        )
    else:
        # 일반 completion (예: Visitor Memory 추출 / Community 요약) — 결정적
        content = "{}"

    return {
        "id": "chatcmpl-fake",
        "object": "chat.completion",
        "created": 0,
        "model": body.get("model", "fake-llm"),
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }


def build_stream_chunks(completion: dict, include_usage: bool = False) -> list[dict]:
    """같은 응답을 OpenAI 스트리밍 청크로 쪼갠다 — 챗 그래프가 stream=true로 부른다(#65: 스트림을 못 받아 위젯이 답을 못 받았다).

    실제 OpenAI처럼 usage 청크는 요청에 stream_options.include_usage가 있을 때만 준다(#86: 늘 주던 대역이 토큰 누락을 숨겼다).
    """
    choice = completion["choices"][0]
    base = {
        "id": completion["id"],
        "object": "chat.completion.chunk",
        "created": completion["created"],
        "model": completion["model"],
    }
    chunks = [
        {**base, "choices": [{"index": 0, "delta": {"role": "assistant", "content": choice["message"]["content"]}, "finish_reason": None}]},
        {**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
    ]
    if include_usage:
        chunks.append({**base, "choices": [], "usage": completion["usage"]})
    return chunks


EMBEDDING_DIM = 1024
EMBEDDING_MODEL = "bge-m3"
_WORD = re.compile(r"\w+", re.UNICODE)


def _feature_slot(feature: str) -> tuple[int, float]:
    digest = hashlib.sha256(feature.encode("utf-8")).digest()
    index = int.from_bytes(digest[:4], "big") % EMBEDDING_DIM
    sign = 1.0 if digest[4] & 1 else -1.0
    return index, sign


def _features(text: str) -> list[str]:
    feats: list[str] = []
    for word in _WORD.findall(text.lower()):
        feats.append(f"w:{word}")
        if len(word) > 1:
            feats.extend(f"b:{word[i:i + 2]}" for i in range(len(word) - 1))
    return feats


def embed_text(text: str) -> list[float]:
    """글 → 1024차원 L2 정규화 벡터(결정적). 특징이 하나도 없는 글(빈 문자열 등)도 글 해시로 고정 벡터를 준다."""
    clean = DELAY_MARKER.sub("", text)
    vec = [0.0] * EMBEDDING_DIM
    for feat in _features(clean) or [f"raw:{clean}"]:
        index, sign = _feature_slot(feat)
        vec[index] += sign
    norm = math.sqrt(sum(v * v for v in vec))
    return [v / norm for v in vec]


def build_embeddings(body: dict) -> dict:
    """OpenAI ``/v1/embeddings`` 요청 dict → 응답 dict. input은 문자열 또는 문자열 목록."""
    raw = body.get("input", "")
    texts = [raw] if isinstance(raw, str) else [t if isinstance(t, str) else json.dumps(t) for t in raw]
    tokens = sum(len(_WORD.findall(t)) for t in texts)
    return {
        "object": "list",
        "model": body.get("model") or EMBEDDING_MODEL,
        "data": [{"object": "embedding", "index": i, "embedding": embed_text(t)} for i, t in enumerate(texts)],
        "usage": {"prompt_tokens": tokens, "total_tokens": tokens},
    }


def _embedding_delay(body: dict) -> float:
    raw = body.get("input", "")
    joined = raw if isinstance(raw, str) else " ".join(t for t in raw if isinstance(t, str))
    match = DELAY_MARKER.search(joined)
    return min(float(match.group(1)), MAX_DELAY_SECONDS) if match else 0.0


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send_json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _send_stream(self, completion, include_usage):
        payload = "".join(
            f"data: {json.dumps(c, ensure_ascii=False)}\n\n" for c in build_stream_chunks(completion, include_usage)
        ) + "data: [DONE]\n\n"
        data = payload.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.rstrip("/") in ("/health", "/v1/health"):
            self._send_json(200, {"status": "ok"})
        elif self.path.rstrip("/") == "/v1/models":
            self._send_json(200, {"object": "list", "data": [{"id": "fake-llm", "object": "model"}]})
        elif self.path.rstrip("/") == "/api/tags":
            self._send_json(200, {"models": [{"name": EMBEDDING_MODEL}]})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            body = {}
        if self.path.rstrip("/").endswith("/chat/completions"):
            marked = _marker_text(body)
            delay = DELAY_MARKER.search(marked)
            if delay:
                time.sleep(min(float(delay.group(1)), MAX_DELAY_SECONDS))
            if FAIL_MARKER in marked:
                self._send_json(400, {"error": {"message": "fake-llm: [[fail]] 마커로 일부러 낸 오류", "type": "invalid_request_error"}})
                return
            completion = build_completion(body)
            if body.get("stream"):
                self._send_stream(completion, bool((body.get("stream_options") or {}).get("include_usage")))
            else:
                self._send_json(200, completion)
        elif self.path.rstrip("/").endswith("/embeddings"):
            delay = _embedding_delay(body)
            if delay:
                time.sleep(delay)
            self._send_json(200, build_embeddings(body))
        else:
            self._send_json(404, {"error": "not found"})


def main():
    port = int(os.environ.get("PORT", "8090"))
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    server.serve_forever()


if __name__ == "__main__":
    main()
