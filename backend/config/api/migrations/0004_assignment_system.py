import django.db.models.deletion
from django.db import migrations, models


def migrate_logs_to_assignments(apps, schema_editor):
    """Convert each legacy Log into a completed QuranRange Assignment and
    re-point its QuranRange rows at it. Legacy attendance/behavior columns
    have no counterpart in the new schema and are dropped with the Log table.
    """
    Log = apps.get_model("api", "Log")
    QuranRange = apps.get_model("api", "QuranRange")
    Assignment = apps.get_model("api", "Assignment")

    for log in Log.objects.all():
        assignment = Assignment.objects.create(
            student_id=log.student_id,
            classroom_id=log.logged_by_id,
            assignment_type="QuranRange",
            date_assigned=log.date,
            date_due=log.date,
            completed=True,
        )
        QuranRange.objects.filter(log_id=log.log_id).update(assignment=assignment)


def reverse_migrate_noop(apps, schema_editor):
    # The legacy Log table cannot be reconstructed losslessly; leave the
    # migrated Assignment/QuranRange rows in place.
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("api", "0003_availability"),
    ]

    operations = [
        migrations.CreateModel(
            name="Assignment",
            fields=[
                ("assignment_id", models.BigAutoField(primary_key=True, serialize=False)),
                ("assignment_type", models.CharField(max_length=100)),
                ("date_assigned", models.DateField()),
                ("date_due", models.DateField()),
                ("completed", models.BooleanField(default=False)),
                ("student", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="assignments", to="api.user")),
                ("classroom", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="assignments", to="api.class")),
            ],
        ),
        migrations.CreateModel(
            name="Attendance_Log",
            fields=[
                ("attendance_log_id", models.BigAutoField(primary_key=True, serialize=False)),
                ("present", models.BooleanField()),
                ("date", models.DateField()),
                ("student", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="attendance_logs", to="api.user")),
                ("classroom", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="attendance_logs", to="api.class")),
            ],
        ),
        # Added nullable first so legacy ranges can be backfilled.
        migrations.AddField(
            model_name="quranrange",
            name="assignment",
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.CASCADE, related_name="quran_ranges", to="api.assignment"),
        ),
        migrations.RunPython(migrate_logs_to_assignments, reverse_migrate_noop),
        migrations.RemoveField(
            model_name="quranrange",
            name="log",
        ),
        migrations.AlterField(
            model_name="quranrange",
            name="assignment",
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="quran_ranges", to="api.assignment"),
        ),
        migrations.DeleteModel(
            name="Log",
        ),
    ]
