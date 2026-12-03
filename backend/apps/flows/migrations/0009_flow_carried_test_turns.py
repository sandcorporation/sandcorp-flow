from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('flows', '0008_embed_origins'),
    ]

    operations = [
        migrations.AddField(
            model_name='flow',
            name='carried_test_turns',
            field=models.PositiveIntegerField(db_default=0, default=0),
        ),
    ]
