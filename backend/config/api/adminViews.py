from django.shortcuts import render, get_object_or_404
from rest_framework import status as http_status
from rest_framework.response import Response
from rest_framework.decorators import api_view
from django.contrib.auth import get_user_model
from .serializers import *
from .models import *
from rest_framework import generics
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.generics import ListAPIView

User = get_user_model()

ROLE_NAME_TO_INT = {"Teacher": 0, "Admin": 1, "Student": 2, "Parent": 3}

# POST /admin/users/create/

# Body for role="Teacher" or role="Admin":
#     { role, first_name, last_name, username, email, password }
#     (mirrors SignupScreen's fields — full account, real credentials)

# Body for role="Student":
#     { role, first_name, last_name, class_id? }
#     (class_id is optional — matches "not assigned by default")
#     Username is auto-generated (first+last, deduplicated with a numeric
#     suffix on collision) and the password defaults to "studentpass",
#     matching the pattern in CreateClassAccounts — but unlike that view,
#     a collision here creates a NEW distinct account rather than silently
#     reusing an existing one, since this endpoint is for adding a brand
#     new user, not enrolling an existing student in another class.

class AllUsersView(ListAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = AdminUserSerializer
    queryset = User.objects.all().order_by("role", "first_name")

class AdminUserDetailView(APIView):
    """
    PATCH  /admin/users/<id>/  — edit first_name/last_name/username/email.
                                  role is intentionally NOT editable here —
                                  it's locked after account creation.
    DELETE /admin/users/<id>/  — delete the account and scrub it out of
                                  every class's teachers/students list so no
                                  class is left pointing at a dead user id.
    """
    permission_classes = [IsAuthenticated]
 
    def patch(self, request, id):
        user = get_object_or_404(User, id=id)
 
        for field in ["first_name", "last_name", "username", "email"]:
            if field in request.data:
                setattr(user, field, request.data[field])
 
        user.save()
        return Response(AdminUserSerializer(user).data)
 
    def delete(self, request, id):
        user = get_object_or_404(User, id=id)
        user_id = user.id
 
        # Iterates every class rather than using a JSONField __contains
        # query, since __contains support for JSONField varies by database
        # backend (reliable on Postgres, inconsistent on SQLite). Fine at
        # masjid scale; revisit if the Class table ever gets huge.
        for classroom in Class.objects.all():
            changed = False
            if classroom.teachers and user_id in classroom.teachers:
                classroom.teachers = [t for t in classroom.teachers if t != user_id]
                changed = True
            if classroom.students and user_id in classroom.students:
                classroom.students = [s for s in classroom.students if s != user_id]
                changed = True
            if changed:
                classroom.save()
 
        user.delete()
        return Response(status=http_status.HTTP_204_NO_CONTENT)

# Return all Classes
class ClassesList(APIView):
    def get(self, request):
        permission_classes = [IsAuthenticated]

        classes = Class.objects
        serializer  = ClassSerializer(classes, many=True)
        return Response(serializer.data)

# Return a specific teacher's details
class TeacherDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, id):
        teacher = User.objects.get(id=id)
        return Response({
            "first_name": teacher.first_name,
            "last_name": teacher.last_name,
            "email": teacher.email,
            "username": teacher.username,
            "id": request.user.id,
        })

class TeachersListView(ListAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = TeacherListSerializer

    def get_queryset(self):
        return User.objects.filter(role=0)  

class UpdateClassView(APIView):
    permission_classes = [IsAuthenticated]
 
    def patch(self, request, id):
        classroom = get_object_or_404(Class, class_id=id)
 
        serializer = UpdateClassSerializer(classroom, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(ClassSerializer(classroom).data)
 
        return Response(serializer.errors, status=http_status.HTTP_400_BAD_REQUEST)

    def delete(self, request, id):
        classroom = get_object_or_404(Class, class_id=id)

        classroom.delete()
        return Response(status=http_status.HTTP_204_NO_CONTENT)
 
class AvailableStudentsView(APIView):

    permission_classes = [IsAuthenticated]
 
    def get(self, request, class_id):
        classroom = get_object_or_404(Class, class_id=class_id)
        enrolled_ids = classroom.students or []
 
        available_students = User.objects.filter(role=2).exclude(id__in=enrolled_ids)
 
        serializer = StudentSerializer(available_students, many=True)
        return Response(serializer.data)

 
class AddStudentsToClassView(APIView):

    permission_classes = [IsAuthenticated]
 
    def post(self, request):
        class_id = request.data.get('class_id')
        student_ids = request.data.get('student_ids')
 
        if class_id is None or not student_ids:
            return Response(
                {"error": "class_id and student_ids are required."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )
 
        if not isinstance(student_ids, list):
            student_ids = [student_ids]
 
        classroom = get_object_or_404(Class, class_id=class_id)
        current_students = classroom.students or []

        valid_ids = set(
            User.objects.filter(id__in=student_ids, role=2).values_list('id', flat=True)
        )
 
        added = []
        for student_id in student_ids:
            if student_id in valid_ids and student_id not in current_students:
                current_students.append(student_id)
                added.append(student_id)
 
        classroom.students = current_students
        classroom.save()
 
        return Response({"students": classroom.students, "added": added}, status=http_status.HTTP_200_OK)
 
#
class RemoveStudentFromClassView(APIView):

    permission_classes = [IsAuthenticated]
 
    def post(self, request):
        class_id = request.data.get('class_id')
        student_id = request.data.get('student_id')
 
        if class_id is None or student_id is None:
            return Response(
                {"error": "class_id and student_id are required."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )
 
        classroom = get_object_or_404(Class, class_id=class_id)
        students = classroom.students or []
 
        if student_id not in students:
            return Response(
                {"error": "That student is not enrolled in this class."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )
 
        students.remove(student_id)
        classroom.students = students
        classroom.save()
 
        return Response({"students": classroom.students}, status=http_status.HTTP_200_OK)

from django.db import transaction
from rest_framework.permissions import BasePermission


class IsAdminRole(BasePermission):
    """Allows authenticated admins (role == 1)."""

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (getattr(user, "role", None) == 1 or user.is_superuser)
        )


def _normalize_id_list(raw_ids):
    if not isinstance(raw_ids, list):
        return []
    result = []
    for val in raw_ids:
        try:
            uid = int(val)
        except (TypeError, ValueError):
            continue
        if uid not in result:
            result.append(uid)
    return result


def _sync_parent_children(parent_user, new_child_ids):
    """
    Synchronizes parent.children and child.parents so every child ID in
    parent.children has parent_user.id in child.parents, and removed children
    no longer point back to parent_user.id.
    """
    new_child_set = set(
        User.objects.filter(id__in=new_child_ids, role=2).values_list("id", flat=True)
    )
    ordered_new_children = [cid for cid in new_child_ids if cid in new_child_set]

    previous_children = set(_normalize_id_list(parent_user.children or []))
    parent_user.children = ordered_new_children
    parent_user.save(update_fields=["children"])

    affected_child_ids = previous_children | new_child_set
    for child in User.objects.filter(id__in=affected_child_ids):
        parents = _normalize_id_list(child.parents or [])
        should_have_parent = child.id in new_child_set
        has_parent = parent_user.id in parents

        if should_have_parent and not has_parent:
            parents.append(parent_user.id)
            child.parents = parents
            child.save(update_fields=["parents"])
        elif not should_have_parent and has_parent:
            child.parents = [pid for pid in parents if pid != parent_user.id]
            child.save(update_fields=["parents"])


def _find_collision_error(username, email, exclude_user_id=None):
    if username:
        qs = User.objects.filter(username__iexact=username)
        if exclude_user_id is not None:
            qs = qs.exclude(id=exclude_user_id)
        if qs.exists():
            return {"username": ["That username is already taken."]}

    if email:
        qs = User.objects.filter(email__iexact=email)
        if exclude_user_id is not None:
            qs = qs.exclude(id=exclude_user_id)
        if qs.exists():
            return {"email": ["That email is already in use."]}

    return None


def _upsert_user_from_data(data, *, is_update_endpoint=False):
    role_name = data.get("role")
    first_name = (data.get("first_name") or "").strip()
    last_name = (data.get("last_name") or "").strip()

    if role_name not in ROLE_NAME_TO_INT:
        return Response(
            {"error": "role must be one of: Teacher, Admin, Student, Parent."},
            status=http_status.HTTP_400_BAD_REQUEST,
        )

    if not first_name or not last_name:
        return Response(
            {"error": "First and last name are required."},
            status=http_status.HTTP_400_BAD_REQUEST,
        )

    role_int = ROLE_NAME_TO_INT[role_name]

    existing = (
        User.objects.filter(
            first_name__iexact=first_name,
            last_name__iexact=last_name,
            role=role_int,
        )
        .order_by("id")
        .first()
    )

    with transaction.atomic():
        if role_name == "Student":
            if existing is None:
                username_base = f"{first_name}{last_name}"
                username = username_base
                suffix = 1
                while User.objects.filter(username=username).exists():
                    suffix += 1
                    username = f"{username_base}{suffix}"

                user = User.objects.create_user(
                    username=username,
                    first_name=first_name,
                    last_name=last_name,
                    password="studentpass",
                    role=role_int,
                )
                created = True
            else:
                user = existing
                user.first_name = first_name
                user.last_name = last_name
                user.save(update_fields=["first_name", "last_name"])
                created = False

            if "class_id" in data:
                class_id = data.get("class_id")
                if class_id:
                    classroom = get_object_or_404(Class, class_id=class_id)
                    students = _normalize_id_list(classroom.students or [])
                    if user.id not in students:
                        students.append(user.id)
                        classroom.students = students
                        classroom.save(update_fields=["students"])

            return Response(
                {
                    "id": user.id,
                    "username": user.username,
                    "role": user.role,
                    "updated": not created,
                },
                status=http_status.HTTP_200_OK if (is_update_endpoint or not created) else http_status.HTTP_201_CREATED,
            )

        # Teacher, Admin, or Parent
        username = (data.get("username") or "").strip()
        email = (data.get("email") or "").strip()
        password = data.get("password")

        if not username or not email:
            return Response(
                {"error": "Username and email are required."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if existing is None and not password:
            return Response(
                {"error": "Password is required when creating a user."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        collision_errors = _find_collision_error(
            username=username,
            email=email,
            exclude_user_id=existing.id if existing else None,
        )
        if collision_errors:
            first_msg = next(iter(collision_errors.values()))[0]
            return Response(
                {"error": first_msg, "errors": collision_errors},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if existing is None:
            user = User.objects.create_user(
                username=username,
                email=email,
                password=password,
                first_name=first_name,
                last_name=last_name,
                role=role_int,
            )
            created = True
        else:
            user = existing
            user.first_name = first_name
            user.last_name = last_name
            user.username = username
            user.email = email
            if password:
                user.set_password(password)
            user.save()
            created = False

        if role_name == "Parent":
            if "email_daily_report" in data:
                user.email_daily_report = bool(data.get("email_daily_report"))
            if "email_trimester_report" in data:
                user.email_trimester_report = bool(data.get("email_trimester_report"))
            if "email_report_card" in data:
                user.email_report_card = bool(data.get("email_report_card"))
            user.save(
                update_fields=[
                    "email_daily_report",
                    "email_trimester_report",
                    "email_report_card",
                ]
            )

            child_ids = _normalize_id_list(data.get("children_ids", []))
            _sync_parent_children(user, child_ids)

        return Response(
            {
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "role": user.role,
                "updated": not created,
            },
            status=http_status.HTTP_200_OK if (is_update_endpoint or not created) else http_status.HTTP_201_CREATED,
        )


class UserLookupView(APIView):
    """
    GET /admin/users/lookup/?first_name=...&last_name=...&role=...
    Matches existing users case-insensitively on (first_name, last_name, role).
    """

    permission_classes = [IsAdminRole]

    def get(self, request):
        first_name = (request.query_params.get("first_name") or "").strip()
        last_name = (request.query_params.get("last_name") or "").strip()
        role_param = request.query_params.get("role")

        if not first_name or not last_name or role_param not in ROLE_NAME_TO_INT:
            return Response(
                {"exists": False, "user": None},
                status=http_status.HTTP_200_OK,
            )

        role_int = ROLE_NAME_TO_INT[role_param]
        user = (
            User.objects.filter(
                first_name__iexact=first_name,
                last_name__iexact=last_name,
                role=role_int,
            )
            .order_by("id")
            .first()
        )

        if not user:
            return Response({"exists": False, "user": None}, status=http_status.HTTP_200_OK)

        return Response(
            {
                "exists": True,
                "user": {
                    "id": user.id,
                    "first_name": user.first_name,
                    "last_name": user.last_name,
                    "username": user.username,
                    "email": user.email,
                    "role": user.role,
                    "children_ids": _normalize_id_list(user.children or []),
                    "email_daily_report": bool(user.email_daily_report),
                    "email_trimester_report": bool(user.email_trimester_report),
                    "email_report_card": bool(user.email_report_card),
                },
            },
            status=http_status.HTTP_200_OK,
        )


class CreateUserView(APIView):
    """POST /admin/users/create/ — creates or updates (upserts) a user."""

    permission_classes = [IsAdminRole]

    def post(self, request):
        return _upsert_user_from_data(request.data, is_update_endpoint=False)


class UpsertUserView(APIView):
    """PUT /admin/users/upsert/ — updates or creates (upserts) a user."""

    permission_classes = [IsAdminRole]

    def put(self, request):
        return _upsert_user_from_data(request.data, is_update_endpoint=True)