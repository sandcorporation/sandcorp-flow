from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("tenants", "0021_trialwithdrawal")]

    operations = [
        migrations.AddField(
            model_name="refreshtoken",
            name="client_hash",
            field=models.CharField(blank=True, db_default="", default="", max_length=64),
        ),
    ]
