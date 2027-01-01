from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Class

User = get_user_model()


class UserEmailCollisionTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user(
            username="collision_teacher", password="pw", role=0
        )
        self.existing = User.objects.create_user(
            username="existing_user",
            email="Existing@example.com",
            password="pw",
            role=2,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.teacher)

    def class_payload(self, name="Collision Class"):
        return {
            "class_name": name,
            "program": "Test Program",
            "schedule": "Mon 10:00",
            "room": "Room 1",
            "teacher_ids": [self.teacher.id],
            "first_names": [],
            "last_names": [],
            "emails": [],
            "is_assignment_based": True,
            "is_log_based": False,
        }

    def test_create_user_reports_both_username_and_email_collisions(self):
        response = self.client.post(
            "/api/admin/users/create/",
            {
                "role": "Teacher",
                "first_name": "New",
                "last_name": "Teacher",
                "username": "EXISTING_USER",
                "email": "existing@EXAMPLE.com",
                "password": "StrongPass1!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(
            set(response.data["errors"]), {"username", "email"}
        )
        self.assertIn("email", response.data["error"])
        self.assertFalse(
            User.objects.filter(first_name="New", last_name="Teacher").exists()
        )

    def test_student_upsert_rejects_an_email_owned_by_another_user(self):
        response = self.client.post(
            "/api/admin/users/create/",
            {
                "role": "Student",
                "first_name": "Another",
                "last_name": "Student",
                "email": "existing@example.com",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("email", response.data["errors"])
        self.assertFalse(User.objects.filter(username="AnotherStudent").exists())

    def test_class_accounts_identifies_existing_and_within_batch_email_collisions(self):
        payload = self.class_payload()
        payload.update(
            {
                "first_names": ["Existing", "Batch", "Batch"],
                "last_names": ["Email", "One", "Two"],
                "emails": [
                    "existing@EXAMPLE.com",
                    "batch@example.com",
                    "BATCH@example.com",
                ],
            }
        )
        response = self.client.post(
            "/api/create_class_accounts/", payload, format="json"
        )

        self.assertEqual(response.status_code, 400, response.data)
        student_errors = {
            int(index): errors
            for index, errors in response.data["errors"]["students"].items()
        }
        self.assertIn("email", student_errors[0])
        self.assertNotIn(1, student_errors)
        self.assertIn("email", student_errors[2])
        self.assertFalse(Class.objects.filter(class_name="Collision Class").exists())
        self.assertFalse(User.objects.filter(first_name="Batch").exists())

    def test_class_accounts_persists_unique_and_blank_student_emails(self):
        payload = self.class_payload("Unique Email Class")
        payload.update(
            {
                "first_names": ["Unique", "NoEmail"],
                "last_names": ["Student", "Student"],
                "emails": ["unique@example.com", ""],
            }
        )
        response = self.client.post(
            "/api/create_class_accounts/", payload, format="json"
        )

        self.assertEqual(response.status_code, 201, response.data)
        created = response.data["created"]
        self.assertEqual(created[0]["email"], "unique@example.com")
        self.assertEqual(created[1]["email"], "")
        self.assertEqual(
            User.objects.get(id=created[0]["student_id"]).email,
            "unique@example.com",
        )
        self.assertEqual(
            User.objects.get(id=created[1]["student_id"]).email,
            "",
        )
