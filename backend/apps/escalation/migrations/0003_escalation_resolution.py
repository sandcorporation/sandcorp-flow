# 종료 사유 칼럼(#471) — nullable 추가뿐이라 되돌릴 수 있다(RemoveField). 기존 행은 채우지 않는다(null = handoff).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('escalation', '0002_claimed_by_membership'),
    ]

    operations = [
        migrations.AddField(
            model_name='escalation',
            name='resolution',
            field=models.CharField(blank=True, choices=[('handoff', 'Handoff'), ('closed', 'Closed')], max_length=10, null=True),
        ),
    ]
