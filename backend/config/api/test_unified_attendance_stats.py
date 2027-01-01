import datetime

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Assignment, Attendance_Log, Class, Log, QuranRange
from api.resolvePages import resolvePages

User = get_user_model()


class UnifiedAttendanceStatsTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user(
            username="unified_teacher", password="pw", role=0
        )
        self.student = User.objects.create_user(
            username="unified_student", password="pw", role=2
        )
        self.classroom = Class.objects.create(
            class_name="Unified attendance",
            teachers=[self.teacher.id],
            students=[self.student.id],
            is_assignment_based=True,
            is_log_based=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)
        self.day = datetime.date(2026, 2, 1)

    def attendance_payload(self, status):
        return {
            "student_id": self.student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": status,
            "date": self.day.isoformat(),
        }

    def student_stats(self):
        response = self.client.get(
            "/api/stats/student/",
            {"student_id": self.student.id, "class_id": self.classroom.class_id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_quick_attendance_maintains_partial_log_and_latest_write_wins(self):
        response = self.client.post(
            "/api/log_attendance/", self.attendance_payload("Present"), format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        attendance = Attendance_Log.objects.get(
            student=self.student, classroom=self.classroom, date=self.day
        )
        partial_log = Log.objects.get(
            student=self.student, logged_by=self.classroom, date=self.day
        )
        self.assertEqual(attendance.status, "Present")
        self.assertEqual(partial_log.attendance, 0)
        self.assertEqual(partial_log.ranges.count(), 0)

        update = self.client.post(
            "/api/update_log/",
            {"log_id": partial_log.log_id, "attendance": 1, "behavior": None},
            format="json",
        )
        self.assertEqual(update.status_code, 200, update.data)
        attendance.refresh_from_db()
        partial_log.refresh_from_db()
        self.assertEqual(attendance.status, "Absent")
        self.assertEqual(partial_log.attendance, 1)
        self.assertEqual(self.student_stats()["unexcused_absence_pct"], 100.0)

        # A later quick-attendance write must win over the older log value.
        response = self.client.post(
            "/api/log_attendance/",
            self.attendance_payload("Excused Absence"),
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        attendance.refresh_from_db()
        partial_log.refresh_from_db()
        self.assertEqual(attendance.status, "Excused Absence")
        self.assertEqual(partial_log.attendance, 2)
        stats = self.student_stats()
        self.assertEqual(stats["unexcused_absence_pct"], 0.0)
        self.assertEqual(stats["attendance_pct"], 100.0)

    def test_log_create_and_quick_attendance_share_one_daily_value(self):
        create = self.client.post(
            "/api/create_log/",
            {
                "student_id": self.student.id,
                "class_id": self.classroom.class_id,
                "date": self.day.isoformat(),
                "attendance": 1,
                "behavior": None,
                "ranges": [],
            },
            format="json",
        )
        self.assertEqual(create.status_code, 201, create.data)
        log = Log.objects.get(log_id=create.data["id"])
        self.assertEqual(
            Attendance_Log.objects.get(
                student=self.student, classroom=self.classroom, date=self.day
            ).status,
            "Absent",
        )

        response = self.client.post(
            "/api/log_attendance/", self.attendance_payload("Present"), format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        log.refresh_from_db()
        self.assertEqual(log.attendance, 0)
        self.assertEqual(self.student_stats()["unexcused_absence_pct"], 0.0)
        self.assertEqual(
            Log.objects.filter(
                student=self.student, logged_by=self.classroom, date=self.day
            ).count(),
            1,
        )

    def test_deleting_sole_log_preserves_independent_attendance(self):
        create = self.client.post(
            "/api/create_log/",
            {
                "student_id": self.student.id,
                "class_id": self.classroom.class_id,
                "date": self.day.isoformat(),
                "attendance": 1,
                "behavior": 4,
                "ranges": [
                    {
                        "input_type": "ayah",
                        "surah": 1,
                        "ayah_init": 1,
                        "ayah_final": 3,
                        "log_type": 1,
                        "passed": True,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(create.status_code, 201, create.data)
        log_id = create.data["id"]
        attendance = Attendance_Log.objects.get(
            student=self.student, classroom=self.classroom, date=self.day
        )

        response = self.client.post(
            "/api/delete_log/", {"log_id": log_id}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(Log.objects.filter(log_id=log_id).exists())
        self.assertEqual(QuranRange.objects.count(), 0)

        # The attendance row is independent of the daily log, so attendance
        # statistics still include the value that Quick Attendance recorded.
        attendance.refresh_from_db()
        self.assertEqual(attendance.status, "Absent")
        attendance_response = self.client.get(
            "/api/attendance/",
            {"class_id": self.classroom.class_id, "date": self.day.isoformat()},
        )
        self.assertEqual(attendance_response.status_code, 200)
        self.assertEqual(
            attendance_response.data[str(self.student.id)]["attendance"],
            "Absent",
        )
        self.assertEqual(self.student_stats()["unexcused_absence_pct"], 100.0)

    def test_deleting_one_same_day_log_preserves_other_records(self):
        old_timestamp = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
        new_timestamp = datetime.datetime(2026, 1, 2, tzinfo=datetime.timezone.utc)
        first = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=0,
            attendance_updated_at=old_timestamp,
        )
        second = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=1,
            attendance_updated_at=new_timestamp,
        )
        unrelated = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day + datetime.timedelta(days=1),
            attendance=2,
        )
        QuranRange.objects.create(
            log=first,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        surviving_range = QuranRange.objects.create(
            log=second,
            surah=2,
            ayah_init=1,
            ayah_final=5,
            log_type=2,
            passed=True,
        )
        attendance = Attendance_Log.objects.create(
            student=self.student,
            classroom=self.classroom,
            date=self.day,
            status="Excused Absence",
            attendance_updated_at=new_timestamp,
        )

        response = self.client.post(
            "/api/delete_log/", {"log_id": first.log_id}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(Log.objects.filter(log_id=first.log_id).exists())
        self.assertTrue(Log.objects.filter(log_id=second.log_id).exists())
        self.assertTrue(Log.objects.filter(log_id=unrelated.log_id).exists())
        self.assertFalse(QuranRange.objects.filter(log=first).exists())
        self.assertTrue(QuranRange.objects.filter(pk=surviving_range.pk).exists())
        self.assertTrue(Attendance_Log.objects.filter(pk=attendance.pk).exists())

    def test_deleting_newer_log_falls_back_to_surviving_older_log(self):
        older = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=0,
            attendance_updated_at=datetime.datetime(
                2026, 1, 1, tzinfo=datetime.timezone.utc
            ),
        )
        newer = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=1,
            attendance_updated_at=datetime.datetime(
                2026, 1, 2, tzinfo=datetime.timezone.utc
            ),
        )

        response = self.client.post(
            "/api/delete_log/", {"log_id": newer.log_id}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(Attendance_Log.objects.exists())

        attendance_response = self.client.get(
            "/api/attendance/",
            {"class_id": self.classroom.class_id, "date": self.day.isoformat()},
        )
        self.assertEqual(attendance_response.status_code, 200)
        record = attendance_response.data[str(self.student.id)]
        self.assertEqual(record["attendance"], "Present")
        self.assertEqual(record["log_id"], older.log_id)

    def test_newer_independent_attendance_wins_after_log_deletion(self):
        log = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=0,
            attendance_updated_at=datetime.datetime(
                2026, 1, 1, tzinfo=datetime.timezone.utc
            ),
        )
        attendance = Attendance_Log.objects.create(
            student=self.student,
            classroom=self.classroom,
            date=self.day,
            status="Absent",
            attendance_updated_at=datetime.datetime(
                2026, 1, 2, tzinfo=datetime.timezone.utc
            ),
        )
        other_day = self.day + datetime.timedelta(days=1)
        unrelated_attendance = Attendance_Log.objects.create(
            student=self.student,
            classroom=self.classroom,
            date=other_day,
            status="Present",
        )

        response = self.client.post(
            "/api/delete_log/", {"log_id": log.log_id}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        attendance.refresh_from_db()
        unrelated_attendance.refresh_from_db()
        self.assertEqual(attendance.status, "Absent")
        self.assertEqual(unrelated_attendance.status, "Present")
        # The unrelated second day is Present, so one of two daily values is
        # an unexcused absence.
        self.assertEqual(
            self.student_stats()["unexcused_absence_pct"], 50.0
        )

    def test_pages_combine_sources_with_unique_memorized_and_additive_review(self):
        first = Assignment.objects.create(
            student=self.student,
            classroom=self.classroom,
            assignment_type="QuranRange",
            date_assigned=self.day,
            date_due=self.day,
            score=80,
        )
        second = Assignment.objects.create(
            student=self.student,
            classroom=self.classroom,
            assignment_type="QuranRange",
            date_assigned=self.day,
            date_due=self.day,
            score=60,
        )
        log = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=0,
            behavior=4,
        )
        memorized = {
            "surah": 2,
            "ayah_init": 1,
            "ayah_final": 5,
            "log_type": 1,
            "passed": True,
        }
        reviewed = {
            "surah": 2,
            "ayah_init": 11,
            "ayah_final": 20,
            "log_type": 2,
            "passed": True,
        }
        for assignment in (first, second):
            QuranRange.objects.create(assignment=assignment, **memorized)
        QuranRange.objects.create(assignment=first, **reviewed)
        QuranRange.objects.create(log=log, **memorized)
        QuranRange.objects.create(log=log, **reviewed)
        QuranRange.objects.create(
            log=log,
            surah=2,
            ayah_init=21,
            ayah_final=30,
            log_type=1,
            passed=False,
        )

        stats = self.student_stats()
        memorized_page_count = len(resolvePages.surahToPages(2, 1, 5))
        reviewed_page_count = len(resolvePages.surahToPages(2, 11, 20))
        self.assertEqual(stats["avg_score"], 70.0)
        self.assertEqual(stats["avg_behavior"], 4.0)
        self.assertEqual(stats["memorized_pages"], memorized_page_count)
        self.assertEqual(stats["reviewed_pages"], reviewed_page_count * 2)

        class_response = self.client.get(
            f"/api/stats/class/{self.classroom.class_id}/"
        )
        self.assertEqual(class_response.status_code, 200, class_response.data)
        self.assertEqual(class_response.data["avg_score"], 70.0)
        self.assertEqual(class_response.data["avg_behavior"], 4.0)
        self.assertEqual(
            class_response.data["avg_memorized_pages"], memorized_page_count
        )
        self.assertEqual(
            class_response.data["avg_reviewed_pages"], reviewed_page_count * 2
        )

    def test_disabled_mode_records_do_not_contribute_to_unified_metrics(self):
        self.classroom.is_log_based = False
        self.classroom.save(update_fields=["is_log_based"])
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=self.classroom,
            assignment_type="QuranRange",
            date_assigned=self.day,
            date_due=self.day,
            score=90,
        )
        QuranRange.objects.create(
            assignment=assignment,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        hidden_log = Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=0,
            behavior=1,
        )
        QuranRange.objects.create(
            log=hidden_log,
            surah=2,
            ayah_init=1,
            ayah_final=5,
            log_type=2,
            passed=True,
        )
        # A disabled log for a rosterless student must not make that student
        # active in the class-level statistics either.
        rosterless_student = User.objects.create_user(
            username="disabled_log_student", password="pw", role=2
        )
        Log.objects.create(
            student=rosterless_student,
            logged_by=self.classroom,
            date=self.day,
            attendance=1,
        )

        stats = self.student_stats()
        self.assertEqual(stats["avg_score"], 90.0)
        self.assertIsNone(stats["avg_behavior"])
        self.assertEqual(stats["log_count"], 0)
        self.assertEqual(stats["reviewed_pages"], 0)
        self.assertEqual(stats["attendance_count"], 0)
        self.assertIsNone(stats["attendance_pct"])
        self.assertIsNone(stats["unexcused_absence_pct"])

        class_response = self.client.get(
            f"/api/stats/class/{self.classroom.class_id}/"
        )
        self.assertEqual(class_response.status_code, 200, class_response.data)
        self.assertEqual(class_response.data["student_count"], 1)
        self.assertEqual(class_response.data["active_student_count"], 1)
        self.assertIsNone(class_response.data["avg_unexcused_absence_pct"])

    def test_disabled_assignment_records_do_not_contribute_to_unified_metrics(self):
        self.classroom.is_assignment_based = False
        self.classroom.is_log_based = True
        self.classroom.save(update_fields=["is_assignment_based", "is_log_based"])
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=self.classroom,
            assignment_type="QuranRange",
            date_assigned=self.day,
            date_due=self.day,
            score=90,
        )
        QuranRange.objects.create(
            assignment=assignment,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=1,
            behavior=4,
        )

        stats = self.student_stats()
        self.assertEqual(stats["assignment_count"], 0)
        self.assertEqual(stats["log_count"], 1)
        self.assertIsNone(stats["avg_score"])
        self.assertEqual(stats["avg_behavior"], 4.0)
        self.assertEqual(stats["memorized_pages"], 0)
        self.assertEqual(stats["reviewed_pages"], 0)
        self.assertEqual(stats["attendance_count"], 1)
        self.assertEqual(stats["unexcused_absence_pct"], 100.0)

    def test_disabled_log_does_not_override_canonical_attendance(self):
        self.classroom.is_log_based = False
        self.classroom.save(update_fields=["is_log_based"])
        Attendance_Log.objects.create(
            student=self.student,
            classroom=self.classroom,
            date=self.day,
            status="Present",
            attendance_updated_at=datetime.datetime(
                2026, 1, 1, tzinfo=datetime.timezone.utc
            ),
        )
        Log.objects.create(
            student=self.student,
            logged_by=self.classroom,
            date=self.day,
            attendance=1,
            attendance_updated_at=datetime.datetime(
                2026, 1, 2, tzinfo=datetime.timezone.utc
            ),
        )

        stats = self.student_stats()
        self.assertEqual(stats["attendance_count"], 1)
        self.assertEqual(stats["attendance_pct"], 100.0)
        self.assertEqual(stats["unexcused_absence_pct"], 0.0)
