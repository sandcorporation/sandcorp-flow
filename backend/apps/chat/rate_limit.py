"""공개 챗 메시지 한도 — 규칙(``chat.*``)과 수치는 ``USAGE["RULES"]``, 세기는 kit_usage(#714).

(tenant, visitor)당 + (tenant, IP)당 + tenant 상한으로 스팸·비용 고갈을 막는다. visitor_id 는 클라이언트가
정하는 값이라 갈아 끼우면 visitor 한도를 비킨다 — 같은 IP 는 IP 한도로 묶는다(#696). IP 는 호출쪽이
``client_ip``(XFF 끝에서 신뢰 프록시 수)로 구해 넘긴다.
"""
from sandcorp_kit.usage.errors import UsageLimitExceeded
from sandcorp_kit.usage.guard import usage_limited

from apps.usage.kit import in_tenant

CALL_TYPE = "chat_message"
WINDOW_SECONDS = 60


@usage_limited(CALL_TYPE, keys={"visitor": lambda visitor, ip: visitor, "ip": lambda visitor, ip: ip})
def _count_message(visitor: str, ip: str) -> None:
    """데코레이터가 한도를 센다."""


def over_limit(tenant_id, visitor_id: str, ip: str) -> int | None:
    """이번 메시지를 센다. 허용하면 None, 한도 초과면 그 창이 풀리기까지 남은 초."""
    with in_tenant(tenant_id):
        try:
            _count_message(visitor_id or "-", ip or "-")
        except UsageLimitExceeded as exc:
            return exc.retry_after or WINDOW_SECONDS
    return None
