import uuid
from typing import TYPE_CHECKING
from django.db import models
from apps.chat.models import ChatSession


class Escalation(models.Model):
    STATUS_PENDING = "pending"
    STATUS_CLAIMED = "claimed"
    STATUS_RESOLVED = "resolved"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_CLAIMED, "Claimed"),
        (STATUS_RESOLVED, "Resolved"),
    ]

    TRIGGER_AI = "ai"
    TRIGGER_VISITOR = "visitor"
    TRIGGER_AGENT = "agent"  # 상담원이 임의 세션을 직접 잡은 수동 takeover (issue 140)
    TRIGGER_CHOICES = [
        (TRIGGER_AI, "AI"),
        (TRIGGER_VISITOR, "Visitor"),
        (TRIGGER_AGENT, "Agent"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(ChatSession, on_delete=models.CASCADE, related_name="escalations")
    if TYPE_CHECKING:
        session_id: uuid.UUID  # FK _id 접근자 — django-types가 추론 못 함
    trigger_type = models.CharField(max_length=10, choices=TRIGGER_CHOICES)
    reason = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    # 끝난 방식(#471) — 값을 채우는 이전은 없다: 기존 행·이 칸을 쓰기 전의 resolved 는 null 이고 「handoff」로 읽는다.
    RESOLUTION_HANDOFF = "handoff"  # AI에게 넘김 — 방문자는 AI 상담으로 이어진다
    RESOLUTION_CLOSED = "closed"    # 사람이 대화를 마침 — 세션이 끝난다
    RESOLUTION_CHOICES = [(RESOLUTION_HANDOFF, "Handoff"), (RESOLUTION_CLOSED, "Closed")]
    resolution = models.CharField(max_length=10, choices=RESOLUTION_CHOICES, null=True, blank=True)

    class Meta:
        db_table = "escalations"


class EscalationClaim(models.Model):
    escalation = models.OneToOneField(Escalation, on_delete=models.CASCADE, related_name="claim")
    # 맡은 멤버(#40). 멤버십이 지워져도(탈퇴 등) 상담 기록은 남긴다.
    claimed_by = models.ForeignKey(
        "tenants.Membership", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    claimed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "escalation_claims"
