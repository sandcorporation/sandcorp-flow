from django.db import migrations, models


def mark_granted(apps, schema_editor):
    """이미 조직을 만든 계정은 무료 대화를 받은 것으로 적는다(#570). 조직이 가진 남은 턴은 그대로 둔다."""
    User = apps.get_model("tenants", "User")
    made = User.objects.filter(trial_granted_at__isnull=True).annotate(first=models.Min("created_tenants__created_at"))
    for user in made.filter(first__isnull=False).iterator():
        User.objects.filter(pk=user.pk).update(trial_granted_at=user.first)


class Migration(migrations.Migration):
    dependencies = [("tenants", "0017_default_system_prompt_korean")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="trial_granted_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.RunPython(mark_granted, migrations.RunPython.noop),
    ]
