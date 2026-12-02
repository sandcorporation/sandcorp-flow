# 새 조직의 기본 지시문을 한국어로(#491). 칼럼 default 만 바꾸고 데이터는 건드리지 않는다 — 기존 조직의 값은 그대로이고
# 옛 코드도 새 스키마에서 그대로 돈다(Django default 는 DB 에 걸리지 않는다).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('tenants', '0016_drop_tenant_name_unique'),
    ]

    operations = [
        migrations.AlterField(
            model_name='tenantconfig',
            name='system_prompt',
            field=models.TextField(default='당신은 친절한 상담 도우미입니다. 질문에 쉽고 간결하게 답하세요.'),
        ),
    ]
