"""토큰 사용량 기록 — flow 의 호출 경로를 kit_usage 에 잇는다(#714).

일 버킷의 원자적 증분·단가·일 경계(``USAGE["TZ"]``, 한국 시간)는 키트가 맡는다. 호출 상세는 Langfuse가,
이 집계는 인앱 뷰가 쓴다.
"""
from django.utils import timezone
from sandcorp_kit.usage import service
from sandcorp_kit.usage.models import MODEL_MAX
from sandcorp_kit.usage.values import Usage

from .context import LLMCall, note_call
from .kit import in_tenant
from .pricing import canonical_model


def record_usage(tenant_id, call_type: str, model: str,
                 input_tokens: int = 0, output_tokens: int = 0) -> None:
    """호출 하나를 kit_usage 일 버킷에 더한다. 단가 표에 있는 모델은 표의 이름으로, 없으면 받은 이름으로
    남는다(비용 0 이 아니라 「단가 모름」)."""
    with in_tenant(tenant_id) as who:
        service.record(
            who,
            call_type=call_type,
            model=(canonical_model(model) or model or "unknown")[:MODEL_MAX],
            usage=Usage(max(0, int(input_tokens or 0)), max(0, int(output_tokens or 0))),
            at=timezone.now(),  # 사용량 화면·단가 대조가 보는 시계와 같게
        )


def record_embedding_usage(resp_json: dict, tenant_id, model: str) -> None:
    """임베딩 응답(OpenAI-호환)의 usage를 읽어 embedding 사용량으로 기록한다.

    OpenAI는 usage.total_tokens(또는 prompt_tokens)를 준다. usage가 없으면(일부 ollama/custom)
    조용히 생략한다(추정은 후속). httpx 직접 호출이라 langchain 콜백이 못 잡으므로 수동 경로.
    """
    if not tenant_id:
        return
    usage = (resp_json or {}).get("usage") or {}
    total = usage.get("total_tokens") or usage.get("prompt_tokens") or 0
    if total:
        # 지금 도는 노드의 수집기에도 남긴다(판단 기록의 노드 토큰·비용). 롤업은 아래 한 번만 — 이중 집계 없음.
        note_call(LLMCall(model, int(total), 0))
        record_usage(tenant_id, "embedding", model, input_tokens=int(total), output_tokens=0)
