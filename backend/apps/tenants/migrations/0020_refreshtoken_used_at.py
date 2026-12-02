from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("tenants", "0019_tenant_trial_not_granted")]

    operations = [
        migrations.AddField(
            model_name="refreshtoken",
            name="used_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
