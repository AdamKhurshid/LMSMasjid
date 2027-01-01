import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("api", "0006_attendance_log_status"),
    ]

    operations = [
        migrations.AddField(
            model_name="class",
            name="is_assignment_based",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="class",
            name="is_log_based",
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name="Log",
            fields=[
                ("log_id", models.BigAutoField(primary_key=True, serialize=False)),
                ("comments", models.CharField(blank=True, max_length=1000, null=True)),
                ("date", models.DateField()),
                ("behavior", models.IntegerField(blank=True, default=5, null=True)),
                ("attendance", models.IntegerField(default=0)),
                (
                    "logged_by",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="student_reading_log",
                        to="api.class",
                    ),
                ),
                (
                    "student",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="reading_log",
                        to="api.user",
                    ),
                ),
            ],
        ),
        migrations.AddField(
            model_name="quranrange",
            name="log",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="ranges",
                to="api.log",
            ),
        ),
        migrations.AlterField(
            model_name="quranrange",
            name="assignment",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="quran_ranges",
                to="api.assignment",
            ),
        ),
        migrations.AddConstraint(
            model_name="class",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(is_assignment_based=True)
                    | models.Q(is_log_based=True)
                ),
                name="class_has_at_least_one_tracking_mode",
            ),
        ),
        migrations.AddConstraint(
            model_name="quranrange",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(assignment__isnull=False, log__isnull=True)
                    | models.Q(assignment__isnull=True, log__isnull=False)
                ),
                name="quran_range_has_exactly_one_parent",
            ),
        ),
    ]
