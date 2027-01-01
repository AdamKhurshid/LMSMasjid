from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Class

User = get_user_model()


class ClassModeTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user(
            username="mode_teacher", password="pw", role=0
        )
        self.admin = User.objects.create_user(
            username="mode_admin", password="pw", role=1
        )
        self.student = User.objects.create_user(
            username="mode_student", password="pw", role=2
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)
        self.admin_client = APIClient()
        self.admin_client.force_authenticate(user=self.admin)

    def _payload(self, name, assignment_based, log_based):
        return {
            "class_name": name,
            "program": "Test Program",
            "schedule": "Mon 10:00",
            "room": "Room 1",
            "teacher_ids": [self.teacher.id],
            "existing_student_ids": [self.student.id],
            "is_assignment_based": assignment_based,
            "is_log_based": log_based,
        }

    def test_create_all_three_class_modes(self):
        cases = [
            ("Assignment Class", True, False, "assignment"),
            ("Log Class", False, True, "log"),
            ("Hybrid Class", True, True, "hybrid"),
        ]
        for name, assignment_based, log_based, class_type in cases:
            with self.subTest(class_type=class_type):
                res = self.client.post(
                    "/api/create_class_accounts/",
                    self._payload(name, assignment_based, log_based),
                    format="json",
                )
                self.assertEqual(res.status_code, 201, res.data)
                self.assertEqual(res.data["class_type"], class_type)
                classroom = Class.objects.get(class_id=res.data["class_id"])
                self.assertEqual(classroom.is_assignment_based, assignment_based)
                self.assertEqual(classroom.is_log_based, log_based)

    def test_create_rejects_neither_mode(self):
        res = self.client.post(
            "/api/create_class_accounts/",
            self._payload("Invalid Class", False, False),
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("is_log_based", res.data)

    def test_legacy_create_defaults_to_assignment_only(self):
        payload = self._payload("Legacy Class", True, False)
        del payload["is_assignment_based"]
        del payload["is_log_based"]
        res = self.client.post(
            "/api/create_class_accounts/", payload, format="json"
        )
        self.assertEqual(res.status_code, 201, res.data)
        self.assertTrue(res.data["is_assignment_based"])
        self.assertFalse(res.data["is_log_based"])

    def test_database_requires_at_least_one_mode(self):
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                Class.objects.create(
                    class_name="Invalid Class",
                    is_assignment_based=False,
                    is_log_based=False,
                )

    def test_admin_update_validates_and_saves_modes(self):
        res = self.client.post(
            "/api/create_class_accounts/",
            self._payload("Editable Class", False, True),
            format="json",
        )
        class_id = res.data["class_id"]
        url = f"/api/admin/update_class/{class_id}/"

        invalid = self.admin_client.patch(
            url,
            {"is_assignment_based": False, "is_log_based": False},
            format="json",
        )
        self.assertEqual(invalid.status_code, 400)

        valid = self.admin_client.patch(
            url,
            {"is_assignment_based": True, "is_log_based": True},
            format="json",
        )
        self.assertEqual(valid.status_code, 200, valid.data)
        self.assertTrue(valid.data["is_assignment_based"])
        self.assertTrue(valid.data["is_log_based"])
        self.assertEqual(valid.data["class_type"], "hybrid")

    def test_class_list_exposes_student_ids_and_legacy_count(self):
        classroom = Class.objects.create(
            class_name="Roster API",
            teachers=[self.teacher.id],
            students=[self.student.id],
        )
        response = self.admin_client.get("/api/admin/classes/")
        self.assertEqual(response.status_code, 200, response.data)
        payload = next(
            item for item in response.data if item["id"] == classroom.class_id
        )
        self.assertEqual(payload["students"], 1)
        self.assertEqual(payload["student_ids"], [self.student.id])

    def test_bulk_import_saves_modes_and_preserves_them_on_update(self):
        payload = {
            "classes": [
                {
                    "class_name": "Imported Log Class",
                    "program": "Test Program",
                    "schedule": "Mon 10:00",
                    "room": "Room 1",
                    "is_assignment_based": False,
                    "is_log_based": True,
                }
            ]
        }
        created = self.admin_client.post(
            "/api/admin/classes/bulk-import/", payload, format="json"
        )
        self.assertEqual(created.status_code, 201, created.data)
        classroom = Class.objects.get(class_id=created.data["created_classes"][0])
        self.assertFalse(classroom.is_assignment_based)
        self.assertTrue(classroom.is_log_based)

        # Omitting mode flags during an import update retains the existing mode.
        updated = self.admin_client.post(
            "/api/admin/classes/bulk-import/",
            {
                "classes": [
                    {
                        "existing_class_id": classroom.class_id,
                        "class_name": classroom.class_name,
                        "program": classroom.program,
                        "schedule": classroom.schedule,
                        "room": "Room 2",
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(updated.status_code, 201, updated.data)
        classroom.refresh_from_db()
        self.assertEqual(classroom.room, "Room 2")
        self.assertFalse(classroom.is_assignment_based)
        self.assertTrue(classroom.is_log_based)

        invalid = self.admin_client.post(
            "/api/admin/classes/bulk-import/",
            {
                "classes": [
                    {
                        "existing_class_id": classroom.class_id,
                        "class_name": classroom.class_name,
                        "program": classroom.program,
                        "schedule": classroom.schedule,
                        "room": "Room 3",
                        "is_assignment_based": False,
                        "is_log_based": False,
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(invalid.status_code, 400, invalid.data)
        classroom.refresh_from_db()
        self.assertEqual(classroom.room, "Room 2")
        self.assertTrue(classroom.is_log_based)
