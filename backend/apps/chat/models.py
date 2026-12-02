import uuid
from typing import TYPE_CHECKING
from django.db import models

if TYPE_CHECKING:
    from apps.escalation.models import Escalation


class ChatSession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField()
    visitor_id = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    is_hitl = models.BooleanField(default=False)
    # 흐름 편집 「시험 한 턴」(#76) 세션. 운영 세션 목록·위젯 세션 재사용에서 빠지고, 공개 흐름 버전에 고정하지 않는다.
    is_test = models.BooleanField(default=False)
    # 대화가 시작 때 고정된 Flow Version(ADR-0027). 배포가 진행 중 대화를 바꾸지 않는다.
    # 이 칸이 생기기 전 세션과 공개 흐름이 없는 테넌트의 세션은 비어 있다.
    flow_version = models.ForeignKey(
        "flows.FlowVersion", null=True, blank=True, on_delete=models.PROTECT, related_name="sessions"
    )
    # 이 세션이 도는 흐름(ADR-0034). 위젯 세션 재사용 키는 (tenant, visitor, flow)다. 기본 흐름 주소면 그때의 기본 흐름,
    # 키 주소면 그 키의 흐름. 기본 흐름이 없는 테넌트의 세션과 시험 세션은 비어 있다.
    flow = models.ForeignKey("flows.Flow", null=True, blank=True, on_delete=models.SET_NULL, related_name="sessions")
    # 키 주소(/chatbot/<slug>/<embed_key>/)로 열었는가. 그렇다면 흐름이 닫히면(임베드 꺼짐·보관) 다음 메시지부터 막는다.
    # 기본 흐름 주소로 연 세션은 기본 흐름이 바뀌어도 고정된 버전으로 계속 답한다.
    opened_by_key = models.BooleanField(default=False)

    # 역참조 매니저(related_name) — django-types는 역참조를 추론하지 못하므로 명시 주석한다.
    if TYPE_CHECKING:
        flow_version_id: uuid.UUID | None
        flow_id: uuid.UUID | None
        messages: "models.Manager[ChatMessage]"
        escalations: "models.Manager[Escalation]"

    class Meta:
        db_table = "chat_sessions"
        indexes = [
            models.Index(fields=["tenant_id", "visitor_id", "flow"], name="chat_session_visitor_flow_idx"),
        ]
        constraints = [
            # 위젯 세션 재사용 키(ADR-0034)마다 열린 세션은 하나다(#416). 첫 연결이 동시에 와도 둘째 INSERT 가 여기 걸려
            # get_or_create 가 IntegrityError 를 받고 첫째 세션을 다시 조회한다. 흐름 없는 세션(NULL)도 같은 키로 본다.
            models.UniqueConstraint(
                fields=["tenant_id", "visitor_id", "flow"],
                condition=models.Q(ended_at__isnull=True, is_test=False),
                nulls_distinct=False,
                name="chat_session_one_open_per_visitor_flow",
            ),
        ]

    def save(self, *args, **kwargs) -> None:
        if self._state.adding:
            from apps.flows.models import Flow, FlowVersion

            if self.flow_id is not None and not Flow.objects.for_tenant(self.tenant_id).filter(pk=self.flow_id).exists():
                raise ValueError("다른 테넌트의 Flow에 대화를 묶을 수 없습니다")
            if self.flow_version_id is None:
                if not self.is_test:  # 시험 세션은 초안으로 돈다 — 배포 버전에 고정하지 않는다
                    self.pin_flow_version()
            elif not FlowVersion.objects.for_tenant(self.tenant_id).filter(pk=self.flow_version_id).exists():
                raise ValueError("다른 테넌트의 Flow Version에 대화를 고정할 수 없습니다")
        update_fields = kwargs.get("update_fields")
        before = (False, False) if self._state.adding else self._cut_state
        super().save(*args, **kwargs)
        if update_fields is not None and not {"is_hitl", "ended_at"} & set(update_fields):
            return  # 이 칸들을 쓰지 않은 저장은 세대를 건드리지 않는다
        # 매 save 가 아니라 「열려 있다 → 사람이 넘겨받음·끝남」 전이일 때만 세대를 올린다(#597). 불러온 때의 상태를 모르면 예전처럼 본다.
        after = (self.is_hitl, self.ended_at is not None)
        if before is None:
            transitioned = any(after)
        else:
            transitioned = any(now and not was for was, now in zip(before, after))
        if transitioned:
            self._cut_ai_stream()
        self._remember_cut_state()

    # 불러온(또는 마지막으로 저장한) 때의 (사람이 넘겨받음, 끝남). None = 모름(지연 로딩된 칸)
    _cut_state: tuple[bool, bool] | None = None

    @classmethod
    def from_db(cls, db, field_names, values, *args, **kwargs):  # fetch_mode 등 장고가 더하는 인자는 그대로 넘긴다
        instance = super().from_db(db, field_names, values, *args, **kwargs)
        instance._remember_cut_state()
        return instance

    def refresh_from_db(self, *args, **kwargs) -> None:
        super().refresh_from_db(*args, **kwargs)
        self._remember_cut_state()

    def _remember_cut_state(self) -> None:
        loaded = self.__dict__  # 지연 로딩된 칸을 읽어 쿼리를 더하지 않는다 — 안 읽힌 칸이 있으면 상태를 모른다
        known = "is_hitl" in loaded and "ended_at" in loaded
        self._cut_state = (bool(loaded["is_hitl"]), loaded["ended_at"] is not None) if known else None

    def _cut_ai_stream(self) -> None:
        """사람이 넘겨받았거나 끝난 상담(#568) — 이미 돌고 있는 AI 턴의 발행을 끊는다. ``save`` 에 두어 넘겨받기·AI 넘김·
        끝내기 어느 길도 빠지지 않는다(이 칸들을 ``QuerySet.update`` 로 쓰지 않는다).

        커밋 전에 한 번(커밋 직후의 발행을 막는다), 커밋 뒤에 한 번(커밋 전에 조회해 옛 상태를 본 턴을 끊는다).
        """
        from django.db import transaction

        from apps.chat.sse import close_ai_stream

        sid = str(self.id)
        close_ai_stream(sid)
        transaction.on_commit(lambda: close_ai_stream(sid))

    def pin_flow_version(self) -> None:
        """세션의 흐름(없으면 그때의 기본 흐름)이 지금 배포한 버전에 고정한다(저장은 부르는 쪽). 고를 흐름이 없으면 그대로."""
        from apps.flows.models import Flow

        flow = (
            Flow.objects.select_related("deployed_version").get(pk=self.flow_id)
            if self.flow_id is not None
            else Flow.default_for(self.tenant_id)
        )
        if flow is not None:
            self.flow = flow
            self.flow_version = flow.deployed_version


class ChatMessage(models.Model):
    ROLE_USER = "user"
    ROLE_ASSISTANT = "assistant"
    ROLE_HUMAN_AGENT = "human_agent"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(ChatSession, on_delete=models.CASCADE, related_name="messages")
    role = models.CharField(max_length=20)
    content = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "chat_messages"
        ordering = ["created_at"]
