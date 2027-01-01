import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("api", "0007_class_tracking_modes"),
    ]

    operations = [
        migrations.AddField(
            model_name="log",
            name="attendance_updated_at",
            field=models.DateTimeField(default=django.utils.timezone.now),
        ),
        migrations.AddField(
            model_name="attendance_log",
            name="attendance_updated_at",
            field=models.DateTimeField(default=django.utils.timezone.now),
        ),
    ]
