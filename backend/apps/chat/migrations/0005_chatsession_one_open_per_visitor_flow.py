"""위젯 세션 재사용 키 (tenant, visitor, flow)마다 열린 세션 하나(#416).

동시 첫 연결로 이미 생긴 중복은 제약 전에 닫는다 — 가장 오래된 세션만 열어 두고 나머지는 ``ended_at`` 을 채운다.
행·메시지는 지우지 않는다(닫힌 세션은 위젯 재사용·메시지 보내기에서만 빠진다).
"""

from django.db import migrations, models
from django.db.models import Count
from django.utils import timezone


def close_duplicate_open_sessions(apps, schema_editor):
    ChatSession = apps.get_model("chat", "ChatSession")
    open_sessions = ChatSession.objects.filter(ended_at__isnull=True, is_test=False)
    groups = (
        open_sessions.values("tenant_id", "visitor_id", "flow_id")
        .annotate(n=Count("id"))
        .filter(n__gt=1)
    )
    now = timezone.now()
    for g in groups:
        same = open_sessions.filter(tenant_id=g["tenant_id"], visitor_id=g["visitor_id"], flow_id=g["flow_id"])
        keep = same.order_by("created_at", "id").values_list("id", flat=True)[0]
        same.exclude(id=keep).update(ended_at=now)


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0004_chatsession_flow"),
    ]

    operations = [
        migrations.RunPython(close_duplicate_open_sessions, migrations.RunPython.noop),
        # 같은 트랜잭션에 밀린 FK 지연 검사가 있으면 CREATE INDEX 가 거부된다(pending trigger events) — 먼저 비운다.
        migrations.RunSQL("SET CONSTRAINTS ALL IMMEDIATE", migrations.RunSQL.noop),
        migrations.AddConstraint(
            model_name="chatsession",
            constraint=models.UniqueConstraint(
                condition=models.Q(("ended_at__isnull", True), ("is_test", False)),
                fields=("tenant_id", "visitor_id", "flow"),
                name="chat_session_one_open_per_visitor_flow",
                nulls_distinct=False,
            ),
        ),
    ]
