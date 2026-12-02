from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("tenants", "0020_refreshtoken_used_at")]

    operations = [
        migrations.CreateModel(
            name="TrialWithdrawal",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("email_hash", models.CharField(max_length=64, unique=True)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
            options={"db_table": "trial_withdrawals"},
        ),
    ]
