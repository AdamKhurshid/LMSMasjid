from django.db import migrations, models


def convert_present_to_status(apps, schema_editor):
    """Map the old boolean `present` flag onto the new 3-state `status`."""
    Attendance_Log = apps.get_model("api", "Attendance_Log")
    for log in Attendance_Log.objects.all():
        log.status = "Present" if log.present else "Absent"
        log.save(update_fields=["status"])


def reverse_convert_status_to_present(apps, schema_editor):
    Attendance_Log = apps.get_model("api", "Attendance_Log")
    for log in Attendance_Log.objects.all():
        log.present = log.status == "Present"
        log.save(update_fields=["present"])


class Migration(migrations.Migration):

    dependencies = [
        ("api", "0005_assignment_score_assignment_weight"),
    ]

    operations = [
        migrations.AddField(
            model_name="attendance_log",
            name="status",
            field=models.CharField(
                choices=[
                    ("Present", "Present"),
                    ("Absent", "Absent"),
                    ("Excused Absence", "Excused Absence"),
                ],
                default="Present",
                max_length=20,
            ),
        ),
        migrations.RunPython(
            convert_present_to_status,
            reverse_convert_status_to_present,
        ),
        migrations.RemoveField(
            model_name="attendance_log",
            name="present",
        ),
    ]