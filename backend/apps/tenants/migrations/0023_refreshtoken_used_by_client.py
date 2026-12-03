from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("tenants", "0022_refreshtoken_client_hash")]

    operations = [
        migrations.AddField(
            model_name="refreshtoken",
            name="used_by_client",
            field=models.CharField(blank=True, db_default="", default="", max_length=64),
        ),
    ]
