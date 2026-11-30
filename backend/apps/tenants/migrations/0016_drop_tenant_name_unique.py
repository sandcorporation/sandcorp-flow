# 조직 이름 중복 허용(#402): 서비스 전체 유일은 slug(공개 주소)만이다.
# 제약을 지우기만 하므로 겹쳐 배포 호환이다 — 옛 코드는 저장 전에 이름을 검사하므로 새 스키마에서도 그대로 돈다.

from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('tenants', '0015_embed_origins'),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name='tenant',
            name='uq_tenant_name_ci',
        ),
    ]
