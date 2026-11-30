"""위젯 세션 재사용 키 (tenant, visitor, flow)마다 열린 세션 하나(#416)."""

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0004_chatsession_flow"),
    ]

    operations = [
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
