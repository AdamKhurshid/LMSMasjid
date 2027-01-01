import datetime
import io

from docx import Document
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Assignment, Attendance_Log, Class, Log, QuranRange
from api.reportDocx import build_custom_range_report, compute_log_progress, compute_log_stats
from api.resolvePages import resolvePages

User = get_user_model()


class ClassModeIntegrationTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user(
            username="integration_teacher", password="pw", role=0
        )
        self.admin = User.objects.create_user(
            username="integration_admin", password="pw", role=1
        )
        self.student = User.objects.create_user(
            username="integration_student", password="pw", role=2
        )
        self.other_student = User.objects.create_user(
            username="integration_student_2", password="pw", role=2
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)
        self.admin_client = APIClient()
        self.admin_client.force_authenticate(user=self.admin)

    def make_class(self, name, assignment_based, log_based, students=None):
        return Class.objects.create(
            class_name=name,
            teachers=[self.teacher.id],
            students=[self.student.id] if students is None else students,
            is_assignment_based=assignment_based,
            is_log_based=log_based,
        )

    def make_log(self, classroom, **overrides):
        values = {
            "student": self.student,
            "logged_by": classroom,
            "date": datetime.date(2026, 1, 5),
            "attendance": 0,
            "behavior": 4,
            "comments": "",
        }
        values.update(overrides)
        return Log.objects.create(**values)

    def test_log_crud_restores_ranges_and_listing_endpoints(self):
        classroom = self.make_class("Log CRUD", False, True)
        create = self.client.post(
            "/api/create_log/",
            {
                "student_id": self.student.id,
                "class_id": classroom.class_id,
                "date": "2026-01-05",
                "attendance": 0,
                "behavior": 4,
                "comments": "Initial",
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
        log = Log.objects.get(log_id=create.data["id"])
        self.assertEqual(log.ranges.count(), 1)
        self.assertIsNone(log.ranges.first().assignment)
        self.assertEqual(log.ranges.first().log, log)

        daily = self.client.get(
            f"/api/class_logs/{classroom.class_id}/", {"date": "2026-01-05"}
        )
        self.assertEqual(daily.status_code, 200, daily.data)
        self.assertEqual(daily.data[0]["log_id"], log.log_id)
        self.assertEqual(daily.data[0]["ranges"][0]["log_type"], "memorization")

        grouped = self.client.get(
            "/api/get_logs/",
            {"class_id": classroom.class_id, "date": "2026-01-05"},
        )
        self.assertEqual(grouped.status_code, 200, grouped.data)
        self.assertEqual(grouped.data[self.student.id][0]["behavior"], 4)

        update = self.client.post(
            "/api/update_log/",
            {
                "log_id": log.log_id,
                "attendance": 1,
                "behavior": 2,
                "comments": "Updated",
                "ranges": [
                    {
                        "input_type": "ayah",
                        "surah": 2,
                        "ayah_init": 1,
                        "ayah_final": 5,
                        "log_type": 2,
                        "passed": False,
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(update.status_code, 200, update.data)
        log.refresh_from_db()
        self.assertEqual(log.attendance, 1)
        self.assertEqual(log.behavior, 2)
        self.assertEqual(log.comments, "Updated")
        self.assertEqual(log.ranges.count(), 1)
        self.assertEqual(log.ranges.first().log_type, 2)
        self.assertFalse(log.ranges.first().passed)

        delete = self.client.post(
            "/api/delete_log/", {"log_id": log.log_id}, format="json"
        )
        self.assertEqual(delete.status_code, 200, delete.data)
        self.assertFalse(Log.objects.filter(log_id=log.log_id).exists())
        self.assertEqual(QuranRange.objects.count(), 0)

    def test_create_log_replaces_same_day_record(self):
        classroom = self.make_class("Daily replacement", False, True)
        payload = {
            "student_id": self.student.id,
            "class_id": classroom.class_id,
            "date": "2026-01-05",
            "comments": "first",
        }
        first = self.client.post("/api/create_log/", payload, format="json")
        payload["comments"] = "second"
        second = self.client.post("/api/create_log/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(
            Log.objects.filter(
                student=self.student, logged_by=classroom, date="2026-01-05"
            ).count(),
            1,
        )
        self.assertEqual(Log.objects.get().comments, "second")

    def test_disabled_log_endpoints_reject_changes_and_preserve_records(self):
        classroom = self.make_class("Assignment only", True, False)
        log = self.make_log(classroom)
        requests = [
            ("post", "/api/create_log/", {
                "student_id": self.student.id,
                "class_id": classroom.class_id,
                "date": "2026-01-06",
            }),
            ("get", f"/api/class_logs/{classroom.class_id}/", {"date": "2026-01-05"}),
            ("get", "/api/get_logs/", {"class_id": classroom.class_id}),
            ("post", "/api/update_log/", {"log_id": log.log_id, "comments": "no"}),
            ("post", "/api/delete_log/", {"log_id": log.log_id}),
        ]
        for method, url, data in requests:
            with self.subTest(url=url, method=method):
                response = getattr(self.client, method)(url, data, format="json")
                self.assertEqual(response.status_code, 400, response.data)
        self.assertTrue(Log.objects.filter(log_id=log.log_id).exists())

    def test_disabled_assignment_endpoints_reject_changes_and_preserve_records(self):
        classroom = self.make_class("Log only", False, True)
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=classroom,
            assignment_type="QuranRange",
            date_assigned=datetime.date(2026, 1, 5),
            date_due=datetime.date(2026, 1, 6),
            score=80,
        )
        attendance = Attendance_Log.objects.create(
            student=self.student,
            classroom=classroom,
            date=datetime.date(2026, 1, 5),
            status="Present",
        )
        quran_range = QuranRange.objects.create(
            assignment=assignment,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        requests = [
            ("post", "/api/create_assignment/", {
                "student_id": self.student.id,
                "class_id": classroom.class_id,
                "date_assigned": "2026-01-05",
                "date_due": "2026-01-06",
            }),
            ("post", "/api/log_attendance/", {
                "student_id": self.student.id,
                "classroom_id": classroom.class_id,
                "attendance": "Present",
                "date": "2026-01-05",
            }),
            ("get", "/api/get_assignments/", {"class_id": classroom.class_id}),
            ("get", "/api/attendance/", {
                "class_id": classroom.class_id, "date": "2026-01-05"
            }),
            ("get", f"/api/class_assignments/{classroom.class_id}/", {
                "date": "2026-01-05"
            }),
            ("post", "/api/update_assignment/", {
                "assignment_id": assignment.assignment_id, "score": 90
            }),
            ("post", "/api/delete_assignment/", {
                "assignment_id": assignment.assignment_id
            }),
            ("post", "/api/grade_range/", {
                "range_id": quran_range.id, "passed": False
            }),
        ]
        for method, url, data in requests:
            with self.subTest(url=url, method=method):
                response = getattr(self.client, method)(url, data, format="json")
                self.assertEqual(response.status_code, 400, response.data)
        self.assertTrue(Assignment.objects.filter(pk=assignment.pk).exists())
        self.assertTrue(Attendance_Log.objects.filter(pk=attendance.pk).exists())
        self.assertTrue(QuranRange.objects.filter(pk=quran_range.pk).exists())

    def test_mode_switch_preserves_both_data_streams(self):
        classroom = self.make_class("Switch modes", True, True)
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=classroom,
            assignment_type="QuranRange",
            date_assigned=datetime.date(2026, 1, 5),
            date_due=datetime.date(2026, 1, 6),
        )
        log = self.make_log(classroom)
        url = f"/api/admin/update_class/{classroom.class_id}/"

        log_only = self.admin_client.patch(
            url, {"is_assignment_based": False, "is_log_based": True}, format="json"
        )
        self.assertEqual(log_only.status_code, 200, log_only.data)
        self.assertEqual(
            self.client.get("/api/get_assignments/", {
                "class_id": classroom.class_id
            }).status_code,
            400,
        )
        self.assertTrue(Assignment.objects.filter(pk=assignment.pk).exists())

        assignment_only = self.admin_client.patch(
            url, {"is_assignment_based": True, "is_log_based": False}, format="json"
        )
        self.assertEqual(assignment_only.status_code, 200, assignment_only.data)
        self.assertEqual(
            self.client.get("/api/get_logs/", {
                "class_id": classroom.class_id
            }).status_code,
            400,
        )
        self.assertTrue(Log.objects.filter(pk=log.pk).exists())
        self.assertTrue(Assignment.objects.filter(pk=assignment.pk).exists())

    def test_hybrid_student_and_class_statistics_are_unified(self):
        classroom = self.make_class(
            "Hybrid stats", True, True, [self.student.id, self.other_student.id]
        )
        Assignment.objects.create(
            student=self.student,
            classroom=classroom,
            assignment_type="QuranRange",
            date_assigned=datetime.date(2026, 1, 5),
            date_due=datetime.date(2026, 1, 6),
            score=80,
        )
        Attendance_Log.objects.create(
            student=self.student,
            classroom=classroom,
            date=datetime.date(2026, 1, 5),
            status="Present",
        )
        first_log = self.make_log(classroom)
        QuranRange.objects.create(
            log=first_log,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        self.make_log(
            classroom, date=datetime.date(2026, 1, 6), attendance=1, behavior=2
        )
        self.make_log(
            classroom, student=self.other_student, behavior=5
        )

        student_response = self.client.get(
            "/api/stats/student/",
            {"student_id": self.student.id, "class_id": classroom.class_id},
        )
        self.assertEqual(student_response.status_code, 200, student_response.data)
        stats = student_response.data
        self.assertEqual(stats["class_type"], "hybrid")
        self.assertEqual(stats["avg_score"], 80.0)
        self.assertEqual(stats["attendance_pct"], 50.0)
        self.assertEqual(stats["log_count"], 2)
        self.assertEqual(stats["unexcused_absence_pct"], 50.0)
        self.assertEqual(stats["avg_behavior"], 3.0)
        self.assertNotIn("assignment_stats", stats)
        self.assertNotIn("log_stats", stats)

        class_response = self.client.get(
            f"/api/stats/class/{classroom.class_id}/"
        )
        self.assertEqual(class_response.status_code, 200, class_response.data)
        class_stats = class_response.data
        self.assertEqual(class_stats["student_count"], 2)
        self.assertEqual(class_stats["active_student_count"], 2)
        self.assertEqual(class_stats["avg_score"], 80.0)
        self.assertEqual(class_stats["avg_unexcused_absence_pct"], 25.0)
        self.assertEqual(class_stats["avg_behavior"], 4.0)
        self.assertNotIn("assignment_stats", class_stats)
        self.assertNotIn("log_stats", class_stats)

    def test_log_only_statistics_use_unified_flat_keys(self):
        classroom = self.make_class("Log stats", False, True)
        self.make_log(classroom, attendance=1, behavior=3)
        response = self.client.get(
            "/api/stats/student/",
            {"student_id": self.student.id, "class_id": classroom.class_id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["log_count"], 1)
        self.assertEqual(response.data["unexcused_absence_pct"], 100.0)
        self.assertEqual(response.data["avg_behavior"], 3.0)
        self.assertIsNone(response.data["avg_score"])
        self.assertNotIn("assignment_stats", response.data)
        self.assertNotIn("log_stats", response.data)

        class_response = self.client.get(
            f"/api/stats/class/{classroom.class_id}/"
        )
        self.assertEqual(class_response.status_code, 200, class_response.data)
        self.assertEqual(class_response.data["avg_unexcused_absence_pct"], 100.0)
        self.assertEqual(class_response.data["avg_behavior"], 3.0)
        self.assertIsNone(class_response.data["avg_score"])
        self.assertNotIn("assignment_stats", class_response.data)
        self.assertNotIn("log_stats", class_response.data)

    def test_parent_payload_includes_log_only_activity(self):
        parent = User.objects.create_user(
            username="integration_parent", password="pw", role=3, children=[self.student.id]
        )
        self.student.parents = [parent.id]
        self.student.save(update_fields=["parents"])
        classroom = self.make_class("Parent logs", False, True, students=[])
        self.make_log(classroom)
        self.client.force_authenticate(user=parent)
        response = self.client.get("/api/parent/children/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["classes"][0]["class_id"], classroom.class_id)
        self.assertEqual(response.data[0]["classes"][0]["stats"]["log_count"], 1)

    def test_parent_payload_keeps_activity_classes_with_their_child(self):
        parent = User.objects.create_user(
            username="integration_parent_two_children",
            password="pw",
            role=3,
            children=[self.student.id, self.other_student.id],
        )
        own_class = self.make_class(
            "First child logs", False, True, students=[self.student.id]
        )
        other_class = self.make_class(
            "Second child logs", False, True, students=[self.other_student.id]
        )
        self.make_log(own_class)
        self.make_log(other_class, student=self.other_student)
        self.client.force_authenticate(user=parent)

        response = self.client.get("/api/parent/children/")
        self.assertEqual(response.status_code, 200, response.data)
        children = {child["id"]: child for child in response.data}
        self.assertEqual(
            [c["class_id"] for c in children[self.student.id]["classes"]],
            [own_class.class_id],
        )
        self.assertEqual(
            [c["class_id"] for c in children[self.other_student.id]["classes"]],
            [other_class.class_id],
        )

    def test_quran_range_requires_exactly_one_parent(self):
        classroom = self.make_class("Range constraint", True, True)
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=classroom,
            assignment_type="QuranRange",
            date_assigned=datetime.date(2026, 1, 5),
            date_due=datetime.date(2026, 1, 5),
        )
        log = self.make_log(classroom)
        values = {"surah": 1, "ayah_init": 1, "ayah_final": 3}
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                QuranRange.objects.create(**values)
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                QuranRange.objects.create(assignment=assignment, log=log, **values)

    def test_custom_reports_use_the_enabled_data_streams(self):
        classroom = self.make_class("Reports", True, True)
        assignment = Assignment.objects.create(
            student=self.student,
            classroom=classroom,
            assignment_type="QuranRange",
            date_assigned=datetime.date(2026, 1, 5),
            date_due=datetime.date(2026, 1, 5),
            score=100,
        )
        QuranRange.objects.create(
            assignment=assignment,
            surah=2,
            ayah_init=1,
            ayah_final=5,
            log_type=1,
            passed=True,
        )
        present_log = self.make_log(classroom)
        QuranRange.objects.create(
            log=present_log,
            surah=1,
            ayah_init=1,
            ayah_final=3,
            log_type=1,
            passed=True,
        )
        self.make_log(
            classroom, date=datetime.date(2026, 1, 6), attendance=1, behavior=2
        )

        logs = list(Log.objects.filter(logged_by=classroom).order_by("date"))
        log_stats = compute_log_stats(logs)
        self.assertEqual(log_stats["total_sessions"], 1)
        self.assertEqual(log_stats["absent_days"], 1)
        self.assertEqual(log_stats["total_ayahs_memorized"], 3)
        log_progress = compute_log_progress(logs)
        self.assertTrue(log_progress["memorized"]["surahs"])
        self.assertEqual(log_progress["reviewed"]["surahs"], [])

        cases = [
            (True, False, "assignment"),
            (False, True, "log"),
            (True, True, "hybrid"),
        ]
        for assignment_based, log_based, mode in cases:
            with self.subTest(mode=mode):
                classroom.is_assignment_based = assignment_based
                classroom.is_log_based = log_based
                classroom.save(update_fields=["is_assignment_based", "is_log_based"])
                content, _ = build_custom_range_report(
                    self.student,
                    classroom,
                    datetime.date(2026, 1, 1),
                    datetime.date(2026, 1, 31),
                )
                self.assertTrue(content.startswith(b"PK"))
                document = Document(io.BytesIO(content))
                parts = [paragraph.text for paragraph in document.paragraphs]
                for table in document.tables:
                    for row in table.rows:
                        parts.extend(cell.text for cell in row.cells)
                text = "\n".join(parts)
                surah_1 = resolvePages.surahName(1)
                surah_2 = resolvePages.surahName(2)
                if mode == "assignment":
                    self.assertIn(surah_2, text)
                    self.assertNotIn(surah_1, text)
                    self.assertNotIn("Log Summary", text)
                elif mode == "log":
                    self.assertIn(surah_1, text)
                    self.assertNotIn(surah_2, text)
                    self.assertNotIn("Assignment Summary", text)
                else:
                    self.assertIn(surah_1, text)
                    self.assertIn(surah_2, text)
                    self.assertIn("Assignment Summary", text)
                    self.assertIn("Log Summary", text)
