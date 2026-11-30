"""테넌트 하나를 자료째 지우는 정리 순서(#369) — Operator 삭제와 체험 테넌트 삭제(``try_tenant``)가 같이 쓴다."""
import uuid

from django.db import transaction

from apps.tenants.models import Tenant


def purge_tenant(tenant_id: uuid.UUID | str) -> None:
    """테넌트와 그 자료를 지운다. 바깥 트랜잭션이 있으면 그 안에서 돈다.

    Tenant FK로 걸린 것(설정·비밀·허용 도메인·멤버·초대·흐름·버전·초안·배포 요청·TrySession·MCP 감사)은 연쇄로
    지워진다. ``tenant_id`` 칸만 가진 것은 여기서 먼저 지운다: 대화 세션(→ 메시지·판단 기록·Escalation 연쇄),
    방문자 메모리, 토큰 사용량, 문서와 지식 그래프. 세션과 흐름의 배포 중 버전이 흐름 버전을 PROTECT로 잡고 있어
    흐름보다 먼저 지우거나 푼다.
    감사용 event_store는 지우지 않는다(append-only).
    """
    from apps.chat.models import ChatSession
    from apps.flows.models import Flow
    from apps.memory.models import VisitorMemory
    from apps.rag.graph_store import GraphStore
    from apps.rag.models import Document
    from apps.usage.models import TokenUsage

    with transaction.atomic():
        ChatSession.objects.filter(tenant_id=tenant_id).delete()
        VisitorMemory.objects.filter(tenant_id=tenant_id).delete()
        TokenUsage.objects.filter(tenant_id=tenant_id).delete()
        Document.objects.filter(tenant_id=tenant_id).delete()
        GraphStore(str(tenant_id)).delete_tenant()
        # 배포 중 버전(Flow.deployed_version)도 PROTECT다 — 같은 연쇄 안에서도 Django가 막으니 먼저 푼다.
        Flow.objects.filter(tenant_id=tenant_id).update(deployed_version=None)
        Tenant.objects.filter(pk=tenant_id).delete()
