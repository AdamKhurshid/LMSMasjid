"""Tests for the assignment-based system: assignment creation, per-range
grading, auto-completion, score/weight, and student filtering.

Run with:
    DJANGO_SETTINGS_MODULE=config.settings_test .venv/bin/python manage.py test
"""
import datetime

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Assignment, Attendance_Log, Class, QuranRange

User = get_user_model()


class AssignmentFlowTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user(username="teacher1", password="pw")
        self.student = User.objects.create_user(username="student1", password="pw")

        self.classroom = Class.objects.create(
            class_name="Tahfiz 101",
            teachers=[self.teacher.id],
            students=[self.student.id],
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)

    # ---- helpers ---------------------------------------------------------
    def _create_assignment(self, ranges=None, **overrides):
        payload = {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
            "assignment_type": "QuranRange",
            "date_assigned": "2026-01-01",
            "date_due": "2026-01-08",
        }
        if ranges is not None:
            payload["ranges"] = ranges
        payload.update(overrides)
        return self.client.post("/api/create_assignment/", payload, format="json")

    # ---- creation --------------------------------------------------------
    def test_create_assignment_with_ranges(self):
        res = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 3},
        ])
        self.assertEqual(res.status_code, 201, res.data)
        assignment_id = res.data["id"]

        assignment = Assignment.objects.get(assignment_id=assignment_id)
        self.assertEqual(assignment.quran_ranges.count(), 1)
        self.assertFalse(assignment.completed)

    def test_create_assignment_validation_due_before_assigned(self):
        res = self._create_assignment(date_assigned="2026-01-10", date_due="2026-01-01")
        self.assertEqual(res.status_code, 400)

    def test_create_assignment_ranges_rejected_for_non_quran_type(self):
        res = self._create_assignment(
            assignment_type="Essay",
            ranges=[{"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 1}],
        )
        self.assertEqual(res.status_code, 400)

    # ---- score / weight --------------------------------------------------
    def test_create_assignment_with_score_and_weight(self):
        res = self._create_assignment(score=85, weight=3)
        self.assertEqual(res.status_code, 201, res.data)
        assignment = Assignment.objects.get(assignment_id=res.data["id"])
        self.assertEqual(assignment.score, 85)
        self.assertEqual(assignment.weight, 3)

    def test_score_out_of_range_rejected(self):
        res = self._create_assignment(score=150)
        self.assertEqual(res.status_code, 400)

    def test_update_assignment_score_and_weight(self):
        create = self._create_assignment()
        assignment_id = create.data["id"]
        res = self.client.post(
            "/api/update_assignment/",
            {"assignment_id": assignment_id, "score": 92, "weight": 2},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.data)
        assignment = Assignment.objects.get(assignment_id=assignment_id)
        self.assertEqual(assignment.score, 92)
        self.assertEqual(assignment.weight, 2)
        # Response payload now exposes score/weight
        self.assertEqual(res.data["score"], 92)
        self.assertEqual(res.data["weight"], 2)

    def test_update_assignment_score_out_of_range_rejected(self):
        create = self._create_assignment()
        res = self.client.post(
            "/api/update_assignment/",
            {"assignment_id": create.data["id"], "score": -5},
            format="json",
        )
        self.assertEqual(res.status_code, 400)

    # ---- per-range grading + auto-completion -----------------------------
    def test_grade_range_auto_completes_when_all_graded(self):
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 2},
            {"input_type": "ayah", "surah": 1, "ayah_init": 3, "ayah_final": 4},
        ])
        assignment = Assignment.objects.get(assignment_id=create.data["id"])
        self.assertFalse(assignment.completed)
        ranges = list(assignment.quran_ranges.all())
        self.assertEqual(len(ranges), 2)

        # Grade only one range — assignment stays open.
        res = self.client.post(
            "/api/grade_range/", {"range_id": ranges[0].id, "passed": True}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.data)
        assignment.refresh_from_db()
        self.assertFalse(assignment.completed)

        # Grade the second range — assignment auto-completes.
        res = self.client.post(
            "/api/grade_range/", {"range_id": ranges[1].id, "passed": False}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.data)
        assignment.refresh_from_db()
        self.assertTrue(assignment.completed)

    def test_grade_range_marks_individual_passed(self):
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 2, "ayah_init": 1, "ayah_final": 1},
        ])
        assignment = Assignment.objects.get(assignment_id=create.data["id"])
        qrange = assignment.quran_ranges.first()

        res = self.client.post(
            "/api/grade_range/", {"range_id": qrange.id, "passed": True}, format="json"
        )
        self.assertEqual(res.status_code, 200)
        qrange.refresh_from_db()
        self.assertTrue(qrange.passed)
        # Assignment auto-completed since it had a single range.
        assignment.refresh_from_db()
        self.assertTrue(assignment.completed)

    def test_grade_range_null_resets_completion(self):
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 3, "ayah_init": 1, "ayah_final": 1},
        ])
        assignment = Assignment.objects.get(assignment_id=create.data["id"])
        qrange = assignment.quran_ranges.first()

        # Grade then ungrade.
        self.client.post("/api/grade_range/", {"range_id": qrange.id, "passed": True}, format="json")
        self.client.post("/api/grade_range/", {"range_id": qrange.id, "passed": None}, format="json")
        assignment.refresh_from_db()
        qrange.refresh_from_db()
        self.assertIsNone(qrange.passed)
        self.assertFalse(assignment.completed)

    # ---- listing / filtering ---------------------------------------------
    def test_get_assignments_student_filter(self):
        other_student = User.objects.create_user(username="student2", password="pw")
        self._create_assignment()  # for self.student
        self.client.post("/api/create_assignment/", {
            "student_id": other_student.id,
            "class_id": self.classroom.class_id,
            "assignment_type": "QuranRange",
            "date_assigned": "2026-01-01",
            "date_due": "2026-01-08",
        }, format="json")

        # Filter to one student.
        res = self.client.get(
            "/api/get_assignments/",
            {"class_id": self.classroom.class_id, "student_id": self.student.id},
        )
        self.assertEqual(res.status_code, 200)
        grouped = res.data
        self.assertIn(self.student.id, grouped)
        self.assertNotIn(other_student.id, grouped)

    def test_get_assignments_returns_score_and_weight(self):
        create = self._create_assignment(score=70, weight=2)
        res = self.client.get(
            "/api/get_assignments/", {"class_id": self.classroom.class_id}
        )
        self.assertEqual(res.status_code, 200)
        rows = res.data[self.student.id]
        self.assertEqual(rows[0]["score"], 70)
        self.assertEqual(rows[0]["weight"], 2)

    # ---- attendance (separate model) --------------------------------------
    def test_log_attendance_creates_attendance_log(self):
        res = self.client.post("/api/log_attendance/", {
            "student_id": self.student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": "Present",
            "date": "2026-01-05",
        }, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        log = Attendance_Log.objects.get(student=self.student)
        self.assertEqual(log.status, "Present")
        self.assertEqual(res.data["attendance"], "Present")

    def test_log_attendance_supports_all_three_statuses(self):
        for status, day in [("Present", "2026-01-05"),
                            ("Absent", "2026-01-06"),
                            ("Excused Absence", "2026-01-07")]:
            res = self.client.post("/api/log_attendance/", {
                "student_id": self.student.id,
                "classroom_id": self.classroom.class_id,
                "attendance": status,
                "date": day,
            }, format="json")
            self.assertEqual(res.status_code, 201, res.data)
            self.assertEqual(res.data["attendance"], status)

        self.assertEqual(Attendance_Log.objects.filter(student=self.student).count(), 3)

    def test_log_attendance_same_day_updates_existing_record(self):
        self.client.post("/api/log_attendance/", {
            "student_id": self.student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": "Absent",
            "date": "2026-01-05",
        }, format="json")
        res = self.client.post("/api/log_attendance/", {
            "student_id": self.student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": "Present",
            "date": "2026-01-05",
        }, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(Attendance_Log.objects.filter(student=self.student).count(), 1)
        self.assertEqual(Attendance_Log.objects.get(student=self.student).status, "Present")

    def test_get_attendance_grouped_by_student(self):
        other_student = User.objects.create_user(username="student2", password="pw")
        self.client.post("/api/log_attendance/", {
            "student_id": self.student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": "Excused Absence",
            "date": "2026-01-05",
        }, format="json")
        self.client.post("/api/log_attendance/", {
            "student_id": other_student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": "Present",
            "date": "2026-01-05",
        }, format="json")

        res = self.client.get("/api/attendance/", {
            "class_id": self.classroom.class_id,
            "date": "2026-01-05",
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data[str(self.student.id)]["attendance"], "Excused Absence")
        self.assertEqual(res.data[str(other_student.id)]["attendance"], "Present")

        # student_id filter
        res = self.client.get("/api/attendance/", {
            "class_id": self.classroom.class_id,
            "date": "2026-01-05",
            "student_id": other_student.id,
        })
        self.assertEqual(list(res.data.keys()), [str(other_student.id)])

    # ---- score = percentage of passed ayahs -------------------------------
    def test_score_is_percentage_of_passed_ayahs(self):
        # 4 ayahs total; 2 of them passed -> 50%.
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 2},
            {"input_type": "ayah", "surah": 1, "ayah_init": 3, "ayah_final": 4},
        ])
        assignment = Assignment.objects.get(assignment_id=create.data["id"])
        ranges = list(assignment.quran_ranges.all())

        res = self.client.post(
            "/api/grade_range/", {"range_id": ranges[0].id, "passed": True}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["score"], 50)

        # Grading the second range passes all 4 ayahs -> 100%.
        res = self.client.post(
            "/api/grade_range/", {"range_id": ranges[1].id, "passed": True}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["score"], 100)

        # Clearing one range drops the score back and un-completes.
        res = self.client.post(
            "/api/grade_range/", {"range_id": ranges[1].id, "passed": None}, format="json"
        )
        self.assertEqual(res.data["score"], 50)
        assignment.refresh_from_db()
        self.assertFalse(assignment.completed)

    def test_update_assignment_ranges_recomputes_score(self):
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 4},
        ])
        assignment_id = create.data["id"]

        # Replace the ranges with two ranges (2 of 4 ayahs passed -> 50%).
        res = self.client.post("/api/update_assignment/", {
            "assignment_id": assignment_id,
            "ranges": [
                {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 2, "passed": True},
                {"input_type": "ayah", "surah": 1, "ayah_init": 3, "ayah_final": 4},
            ],
        }, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["score"], 50)

    def test_update_assignment_completed_recomputes_score(self):
        create = self._create_assignment(ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 3},
        ])
        assignment_id = create.data["id"]
        assignment = Assignment.objects.get(assignment_id=assignment_id)
        qrange = assignment.quran_ranges.first()
        qrange.passed = True
        qrange.save(update_fields=["passed"])

        res = self.client.post("/api/update_assignment/", {
            "assignment_id": assignment_id,
            "completed": True,
        }, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["score"], 100)


class StatsFlowTests(TestCase):
    """Student-level and class-level statistics endpoints."""

    def setUp(self):
        self.teacher = User.objects.create_user(username="teacher1", password="pw")
        self.student = User.objects.create_user(username="student1", password="pw")

        self.classroom = Class.objects.create(
            class_name="Tahfiz 101",
            teachers=[self.teacher.id],
            students=[self.student.id],
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)

    # ---- helpers ---------------------------------------------------------
    def _create_assignment(self, ranges=None, **overrides):
        payload = {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
            "assignment_type": "QuranRange",
            "date_assigned": "2026-01-01",
            "date_due": "2026-01-08",
        }
        if ranges is not None:
            payload["ranges"] = ranges
        payload.update(overrides)
        return self.client.post("/api/create_assignment/", payload, format="json")

    def _attend(self, student, status, day):
        return self.client.post("/api/log_attendance/", {
            "student_id": student.id,
            "classroom_id": self.classroom.class_id,
            "attendance": status,
            "date": day,
        }, format="json")

    def _seed_student(self):
        """Assignments with known scores and passed/failed Quran ranges.

        Page math (Madani mushaf): Al-Baqarah 1-5 -> page 2, 6-10 -> page 3,
        11-20 -> pages 3-4, 21-30 -> pages 4-6 (page 6 starts at 2:30).
        """
        self._create_assignment(score=80, ranges=[
            {"input_type": "ayah", "surah": 2, "ayah_init": 1, "ayah_final": 5,
             "log_type": 1, "passed": True},
            {"input_type": "ayah", "surah": 2, "ayah_init": 6, "ayah_final": 10,
             "log_type": 1, "passed": True},
            {"input_type": "ayah", "surah": 2, "ayah_init": 11, "ayah_final": 20,
             "log_type": 2, "passed": True},
        ])
        self._create_assignment(score=60, ranges=[
            # Overlaps the first assignment's pages {2,3}; unique pages stay {2,3}.
            {"input_type": "ayah", "surah": 2, "ayah_init": 4, "ayah_final": 6,
             "log_type": 1, "passed": True},
            {"input_type": "ayah", "surah": 2, "ayah_init": 21, "ayah_final": 30,
             "log_type": 2, "passed": True},
            # Failed range must not count toward pages.
            {"input_type": "ayah", "surah": 2, "ayah_init": 31, "ayah_final": 40,
             "log_type": 1, "passed": False},
        ])
        # Present + Absent -> 50% attendance.
        self._attend(self.student, "Present", "2026-01-05")
        self._attend(self.student, "Absent", "2026-01-06")

    # ---- student stats ---------------------------------------------------
    def test_student_stats_requires_params(self):
        res = self.client.get("/api/stats/student/")
        self.assertEqual(res.status_code, 400)

    def test_student_stats_computation(self):
        self._seed_student()

        res = self.client.get("/api/stats/student/", {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["avg_score"], 70.0)  # (80 + 60) / 2
        self.assertEqual(res.data["attendance_pct"], 50.0)  # 1 of 2 attended
        self.assertEqual(res.data["unexcused_absence_pct"], 50.0)
        self.assertEqual(res.data["memorized_pages"], 2)  # unique pages {2, 3}
        self.assertEqual(res.data["reviewed_pages"], 5)  # pages 3-4 + 4-6

    def test_excused_absence_counts_as_attended(self):
        self._attend(self.student, "Present", "2026-01-05")
        self._attend(self.student, "Excused Absence", "2026-01-06")
        self._attend(self.student, "Absent", "2026-01-07")

        res = self.client.get("/api/stats/student/", {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        # 2 of 3 records attended (excused counts); only 1 is an unexcused
        # absence — if excused counted as unexcused this would be 66.7.
        self.assertEqual(res.data["attendance_pct"], 66.7)
        self.assertEqual(res.data["unexcused_absence_pct"], 33.3)

    def test_student_stats_no_data_returns_nulls(self):
        res = self.client.get("/api/stats/student/", {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertIsNone(res.data["avg_score"])
        self.assertIsNone(res.data["attendance_pct"])
        self.assertEqual(res.data["memorized_pages"], 0)
        self.assertEqual(res.data["reviewed_pages"], 0)

    # ---- class stats -----------------------------------------------------
    def test_class_stats_averages_active_students_only(self):
        self._seed_student()

        # A second student with only attendance: active, no assignment scores.
        student2 = User.objects.create_user(username="student2", password="pw")
        self._attend(student2, "Present", "2026-01-05")
        self._attend(student2, "Present", "2026-01-06")

        # A third student on the roster with no data at all: counted in
        # student_count but excluded from the averages.
        student3 = User.objects.create_user(username="student3", password="pw")
        self.classroom.students = [self.student.id, student3.id]
        self.classroom.save(update_fields=["students"])

        res = self.client.get(f"/api/stats/class/{self.classroom.class_id}/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["student_count"], 3)
        self.assertEqual(res.data["active_student_count"], 2)
        # Average unexcused absence of 50.0% and 0.0%.
        self.assertEqual(res.data["avg_unexcused_absence_pct"], 25.0)
        # Only student 1 has assignment scores (avg 70.0); page averages cover
        # both active students, so student2's zeros pull them down.
        self.assertEqual(res.data["avg_score"], 70.0)
        self.assertEqual(res.data["avg_memorized_pages"], 1.0)  # (2 + 0) / 2
        self.assertEqual(res.data["avg_reviewed_pages"], 2.5)  # (5 + 0) / 2

    def test_class_stats_has_one_unified_metric_set(self):
        res = self.client.get(f"/api/stats/class/{self.classroom.class_id}/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertIsNone(res.data["avg_behavior"])
        self.assertIsNone(res.data["avg_unexcused_absence_pct"])
        self.assertNotIn("assignment_stats", res.data)
        self.assertNotIn("log_stats", res.data)

    def test_class_stats_empty_class(self):
        empty = Class.objects.create(class_name="Empty 101", teachers=[self.teacher.id])
        res = self.client.get(f"/api/stats/class/{empty.class_id}/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["student_count"], 0)
        self.assertEqual(res.data["active_student_count"], 0)
        self.assertIsNone(res.data["avg_unexcused_absence_pct"])
        self.assertIsNone(res.data["avg_score"])


class ParentPortalTests(TestCase):
    """Parent portal: children overview, notification settings, scoped
    assignments, and the daily ayah memorization timeline."""

    def setUp(self):
        self.parent = User.objects.create_user(
            username="parent1", password="pw", role=3
        )
        self.student = User.objects.create_user(
            username="student1", password="pw", role=2
        )
        self.other_student = User.objects.create_user(
            username="student2", password="pw", role=2
        )
        self.teacher = User.objects.create_user(username="teacher1", password="pw")

        # Link parent <-> student in both directions.
        self.parent.children = [self.student.id]
        self.parent.save(update_fields=["children"])
        self.student.parents = [self.parent.id]
        self.student.save(update_fields=["parents"])

        self.classroom = Class.objects.create(
            class_name="Tahfiz 101",
            teachers=[self.teacher.id],
            students=[self.student.id, self.other_student.id],
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.parent)

    # ---- helpers ---------------------------------------------------------
    def _create_assignment(self, student=None, ranges=None, **overrides):
        student = student or self.student
        payload = {
            "student_id": student.id,
            "class_id": self.classroom.class_id,
            "assignment_type": "QuranRange",
            "date_assigned": "2026-01-01",
            "date_due": "2026-01-08",
        }
        if ranges is not None:
            payload["ranges"] = ranges
        payload.update(overrides)
        res = self.client.post("/api/create_assignment/", payload, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        return res.data["id"]

    # ---- children overview ------------------------------------------------
    def test_children_lists_linked_students_with_class_stats(self):
        self.client.force_authenticate(user=self.teacher)
        self._create_assignment(score=90, ranges=[
            {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 7,
             "log_type": 1, "passed": True},
        ])
        self.client.force_authenticate(user=self.parent)

        res = self.client.get("/api/parent/children/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(len(res.data), 1)

        child = res.data[0]
        self.assertEqual(child["id"], self.student.id)
        self.assertEqual(len(child["classes"]), 1)

        cls = child["classes"][0]
        self.assertEqual(cls["class_id"], self.classroom.class_id)
        self.assertEqual(cls["class_name"], "Tahfiz 101")
        stats = cls["stats"]
        self.assertEqual(stats["avg_score"], 90.0)
        self.assertEqual(stats["memorized_pages"], 1)  # Al-Fatiha = page 1

    def test_children_empty_for_unlinked_parent(self):
        stranger = User.objects.create_user(username="parent2", password="pw", role=3)
        self.client.force_authenticate(user=stranger)
        res = self.client.get("/api/parent/children/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data, [])

    def test_children_requires_authentication(self):
        self.client.force_authenticate(user=None)
        res = self.client.get("/api/parent/children/")
        self.assertIn(res.status_code, (401, 403))

    # ---- notification settings ---------------------------------------------
    def test_notification_settings_get_defaults(self):
        res = self.client.get("/api/parent/notification_settings/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data, {
            "email_daily_report": False,
            "email_trimester_report": False,
            "email_report_card": False,
        })

    def test_notification_settings_update_persists(self):
        res = self.client.put("/api/parent/notification_settings/", {
            "email_daily_report": True,
            "email_report_card": True,
        }, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data["email_daily_report"])
        self.assertTrue(res.data["email_report_card"])
        self.assertFalse(res.data["email_trimester_report"])

        self.parent.refresh_from_db()
        self.assertTrue(self.parent.email_daily_report)
        self.assertTrue(self.parent.email_report_card)
        self.assertFalse(self.parent.email_trimester_report)

    def test_notification_settings_patch_partial(self):
        res = self.client.patch("/api/parent/notification_settings/", {
            "email_trimester_report": True,
        }, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data["email_trimester_report"])

    def test_notification_settings_requires_authentication(self):
        self.client.force_authenticate(user=None)
        res = self.client.get("/api/parent/notification_settings/")
        self.assertIn(res.status_code, (401, 403))

    # ---- assignments -------------------------------------------------------
    def test_parent_assignments_returns_own_child_only(self):
        own_id = self._create_assignment()
        other_id = self._create_assignment(student=self.other_student)

        res = self.client.get("/api/parent/assignments/", {
            "student_id": self.student.id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        ids = [a["id"] for a in res.data]
        self.assertIn(own_id, ids)
        self.assertNotIn(other_id, ids)

    def test_parent_assignments_filter_by_class(self):
        self._create_assignment()
        res = self.client.get("/api/parent/assignments/", {
            "student_id": self.student.id,
            "class_id": self.classroom.class_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(len(res.data), 1)

    def test_parent_assignments_requires_student_id(self):
        res = self.client.get("/api/parent/assignments/")
        self.assertEqual(res.status_code, 400)

    def test_parent_assignments_forbidden_for_unlinked_student(self):
        res = self.client.get("/api/parent/assignments/", {
            "student_id": self.other_student.id,
        })
        self.assertEqual(res.status_code, 403)

    # ---- memorization timeline ----------------------------------------------
    def test_timeline_spreads_remaining_ayahs_across_days(self):
        # 2026-01-01 assigned, due 2026-01-08 -> frozen "today" is the due
        # window; use freezegun-free approach by creating the assignment with
        # a due date relative to now instead.
        import datetime as dt
        from django.utils import timezone

        today = timezone.localdate()
        assignment_id = self._create_assignment(
            date_assigned=today.isoformat(),
            date_due=(today + dt.timedelta(days=4)).isoformat(),
            ranges=[
                # 7 ayahs passed (Al-Fatiha); 13 unpassed (Al-Baqarah 1-13)
                # spread over 5 days -> 13 = 3+3+3+2+2.
                {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 7,
                 "log_type": 1, "passed": True},
                {"input_type": "ayah", "surah": 2, "ayah_init": 1, "ayah_final": 13,
                 "log_type": 1, "passed": None},
            ],
        )

        res = self.client.get("/api/parent/memorization_timeline/", {
            "assignment_id": assignment_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["total_remaining_ayahs"], 13)
        self.assertFalse(res.data["overdue"])
        # 5 days from today through the due date (inclusive).
        self.assertEqual(len(res.data["timeline"]), 5)
        self.assertEqual(
            sum(day["ayah_count"] for day in res.data["timeline"]), 13
        )
        # Even spread: first days get the remainder.
        counts = [day["ayah_count"] for day in res.data["timeline"]]
        self.assertEqual(counts, sorted(counts, reverse=True))
        self.assertEqual(max(counts) - min(counts), 1)

    def test_timeline_skips_passed_ranges(self):
        import datetime as dt
        from django.utils import timezone

        today = timezone.localdate()
        assignment_id = self._create_assignment(
            date_assigned=today.isoformat(),
            date_due=(today + dt.timedelta(days=2)).isoformat(),
            ranges=[
                {"input_type": "ayah", "surah": 1, "ayah_init": 1, "ayah_final": 7,
                 "log_type": 1, "passed": True},
            ],
        )
        res = self.client.get("/api/parent/memorization_timeline/", {
            "assignment_id": assignment_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["total_remaining_ayahs"], 0)
        self.assertEqual(
            sum(day["ayah_count"] for day in res.data["timeline"]), 0
        )

    def test_timeline_overdue_gets_single_day(self):
        import datetime as dt
        from django.utils import timezone

        today = timezone.localdate()
        assignment_id = self._create_assignment(
            date_assigned=(today - dt.timedelta(days=10)).isoformat(),
            date_due=(today - dt.timedelta(days=1)).isoformat(),
            ranges=[
                {"input_type": "ayah", "surah": 99, "ayah_init": 1, "ayah_final": 6,
                 "log_type": 1, "passed": None},
            ],
        )
        res = self.client.get("/api/parent/memorization_timeline/", {
            "assignment_id": assignment_id,
        })
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data["overdue"])
        self.assertEqual(len(res.data["timeline"]), 1)
        self.assertEqual(res.data["timeline"][0]["ayah_count"], 6)

    def test_timeline_requires_assignment_id(self):
        res = self.client.get("/api/parent/memorization_timeline/")
        self.assertEqual(res.status_code, 400)

    def test_timeline_forbidden_for_unlinked_student(self):
        other_id = self._create_assignment(student=self.other_student)
        res = self.client.get("/api/parent/memorization_timeline/", {
            "assignment_id": other_id,
        })
        self.assertEqual(res.status_code, 403)

    def test_timeline_rejects_non_quran_assignment(self):
        import datetime as dt
        from django.utils import timezone

        today = timezone.localdate()
        assignment_id = self._create_assignment(
            assignment_type="Essay",
            date_assigned=today.isoformat(),
            date_due=(today + dt.timedelta(days=2)).isoformat(),
        )
        res = self.client.get("/api/parent/memorization_timeline/", {
            "assignment_id": assignment_id,
        })
        self.assertEqual(res.status_code, 404)
