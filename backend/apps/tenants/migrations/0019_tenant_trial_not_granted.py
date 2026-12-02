from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("tenants", "0018_user_trial_granted_at")]

    operations = [
        migrations.AddField(
            model_name="tenant",
            name="trial_not_granted",
            field=models.BooleanField(default=False, db_default=False),
        ),
    ]
