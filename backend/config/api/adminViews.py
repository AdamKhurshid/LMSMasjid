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
from django.db import transaction
from rest_framework.permissions import BasePermission



User = get_user_model()

ROLE_NAME_TO_INT = {"Teacher": 0, "Admin": 1, "Student": 2, "Parent": 3}

class IsAdminRole(BasePermission):
    """Allows authenticated admins (role == 1)."""

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (getattr(user, "role", None) == 1 or user.is_superuser)
        )

## Exposed to Non-Admins ##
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
    permission_classes = [IsAdminRole]
 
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
## Exposed to Non-Admins ##
class ClassesList(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        classes = Class.objects
        serializer  = ClassSerializer(classes, many=True)
        return Response(serializer.data)

# Return a specific teacher's details
class TeacherDetailView(APIView):
    permission_classes = [IsAdminRole]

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
    permission_classes = [IsAdminRole]
    serializer_class = TeacherListSerializer

    def get_queryset(self):
        return User.objects.filter(role=0)  

class UpdateClassView(APIView):
    permission_classes = [IsAdminRole]

    def patch(self, request, id):
        classroom = Class.objects.filter(class_id=id).first() or get_object_or_404(Class, pk=id)

        data = request.data.copy() if hasattr(request.data, "copy") else dict(request.data)

        if "teachers" in data:
            raw_teacher_ids = _normalize_id_list(data.get("teachers") or [])
            valid_teacher_ids = set(
                User.objects.filter(id__in=raw_teacher_ids, role=0).values_list("id", flat=True)
            )
            data["teachers"] = [tid for tid in raw_teacher_ids if tid in valid_teacher_ids]

        if "students" in data:
            raw_student_ids = _normalize_id_list(data.get("students") or [])
            valid_student_ids = set(
                User.objects.filter(id__in=raw_student_ids, role=2).values_list("id", flat=True)
            )
            data["students"] = [sid for sid in raw_student_ids if sid in valid_student_ids]

        serializer = UpdateClassSerializer(classroom, data=data, partial=True)
        if serializer.is_valid():
            updated = serializer.save()
            return Response(ClassSerializer(updated).data)

        return Response(serializer.errors, status=http_status.HTTP_400_BAD_REQUEST)

    def delete(self, request, id):
        classroom = get_object_or_404(Class, class_id=id)

        classroom.delete()
        return Response(status=http_status.HTTP_204_NO_CONTENT)
 
class AvailableStudentsView(APIView):

    permission_classes = [IsAdminRole]
 
    def get(self, request, class_id):
        classroom = get_object_or_404(Class, class_id=class_id)
        enrolled_ids = classroom.students or []
 
        available_students = User.objects.filter(role=2).exclude(id__in=enrolled_ids)
 
        serializer = StudentSerializer(available_students, many=True)
        return Response(serializer.data)

 
class AddStudentsToClassView(APIView):

    permission_classes = [IsAdminRole]
 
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

    permission_classes = [IsAdminRole]
 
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
    """Return every credential collision so callers can show all bad fields."""
    errors = {}
    if username:
        qs = User.objects.filter(username__iexact=username)
        if exclude_user_id is not None:
            qs = qs.exclude(id=exclude_user_id)
        if qs.exists():
            errors["username"] = ["That username is already taken."]

    if email:
        qs = User.objects.filter(email__iexact=email)
        if exclude_user_id is not None:
            qs = qs.exclude(id=exclude_user_id)
        if qs.exists():
            errors["email"] = ["That email is already in use."]

    return errors or None


def _collision_message(errors):
    return "; ".join(messages[0] for messages in errors.values())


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
            email = (data.get("email") or "").strip()
            if existing is None:
                username_base = f"{first_name}{last_name}"
                username = username_base
                suffix = 1
                while User.objects.filter(username=username).exists():
                    suffix += 1
                    username = f"{username_base}{suffix}"

                collision_errors = _find_collision_error(username, email)
                if collision_errors:
                    return Response(
                        {
                            "error": _collision_message(collision_errors),
                            "errors": collision_errors,
                        },
                        status=http_status.HTTP_400_BAD_REQUEST,
                    )
                user = User.objects.create_user(
                    username=username,
                    first_name=first_name,
                    last_name=last_name,
                    email=email,
                    password="studentpass",
                    role=role_int,
                )
                created = True
            else:
                user = existing
                if email:
                    collision_errors = _find_collision_error(
                        user.username,
                        email,
                        exclude_user_id=user.id,
                    )
                    if collision_errors:
                        return Response(
                            {
                                "error": _collision_message(collision_errors),
                                "errors": collision_errors,
                            },
                            status=http_status.HTTP_400_BAD_REQUEST,
                        )
                user.first_name = first_name
                user.last_name = last_name
                update_fields = ["first_name", "last_name"]
                if email:
                    user.email = email
                    update_fields.append("email")
                user.save(update_fields=update_fields)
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
                    "email": user.email,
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
            return Response(
                {"error": _collision_message(collision_errors), "errors": collision_errors},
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

## Exposed to Non-Admins ##
class UserLookupView(APIView):
    """
    GET /admin/users/lookup/?first_name=...&last_name=...&role=...
    Matches existing users case-insensitively on (first_name, last_name, role).
    """

    permission_classes = [IsAuthenticated]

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

## Exposed to Non-Admins ##
class CreateUserView(APIView):
    """POST /admin/users/create/ — creates or updates (upserts) a user."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        return _upsert_user_from_data(request.data, is_update_endpoint=False)


class UpsertUserView(APIView):
    """PUT /admin/users/upsert/ — updates or creates (upserts) a user."""

    permission_classes = [IsAdminRole]

    def put(self, request):
        return _upsert_user_from_data(request.data, is_update_endpoint=True)

class BulkImportClassesView(APIView):
    """
    POST /admin/classes/bulk-import/
    Creates or updates multiple Class records from staged CSV data, resolving
    existing or newly created Teacher (role=0) and Student (role=2) users.
    """

    permission_classes = [IsAdminRole]

    def _resolve_teacher(self, entry):
        existing_id = entry.get("existing_id")
        is_existing = bool(entry.get("is_existing"))
        first_name = (entry.get("first_name") or "").strip()
        last_name = (entry.get("last_name") or "").strip()
        username = (entry.get("username") or "").strip()
        email = (entry.get("email") or "").strip()
        password = entry.get("password") or ""

        if not first_name or not last_name:
            raise ValueError("Every teacher must have a first_name and last_name.")

        if existing_id is not None:
            teacher = User.objects.filter(id=existing_id, role=0).first()
            if teacher is None:
                raise ValueError(f"Existing teacher id={existing_id} was not found.")
            teacher.first_name = first_name
            teacher.last_name = last_name
            teacher.save(update_fields=["first_name", "last_name"])
            return teacher, False

        matched = (
            User.objects.filter(
                first_name__iexact=first_name,
                last_name__iexact=last_name,
                role=0,
            )
            .order_by("id")
            .first()
        )

        if matched is not None:
            target_username = username or matched.username
            target_email = email or matched.email
            collision = _find_collision_error(
                target_username,
                target_email,
                exclude_user_id=matched.id,
            )
            if collision:
                msg = _collision_message(collision)
                raise ValueError(f"Teacher {first_name} {last_name}: {msg}")

            matched.first_name = first_name
            matched.last_name = last_name
            matched.username = target_username
            matched.email = target_email
            if password:
                matched.set_password(password)
            matched.save()
            return matched, False

        if is_existing:
            raise ValueError(f"Existing teacher {first_name} {last_name} was not found.")

        if not username or not email or not password:
            raise ValueError(
                f"New teacher {first_name} {last_name} requires username, email, and password."
            )

        collision = _find_collision_error(username, email)
        if collision:
            msg = _collision_message(collision)
            raise ValueError(f"Teacher {first_name} {last_name}: {msg}")

        teacher = User.objects.create_user(
            username=username,
            email=email,
            password=password,
            first_name=first_name,
            last_name=last_name,
            role=0,
        )
        return teacher, True

    def _resolve_student(self, entry):
        existing_id = entry.get("existing_id")
        first_name = (entry.get("first_name") or "").strip()
        last_name = (entry.get("last_name") or "").strip()

        if not first_name or not last_name:
            raise ValueError("Every student must have a first_name and last_name.")

        if existing_id is not None:
            student = User.objects.filter(id=existing_id, role=2).first()
            if student is None:
                raise ValueError(f"Existing student id={existing_id} was not found.")
            return student, False

        matched = (
            User.objects.filter(
                first_name__iexact=first_name,
                last_name__iexact=last_name,
                role=2,
            )
            .order_by("id")
            .first()
        )
        if matched is not None:
            return matched, False

        username_base = f"{first_name}{last_name}"
        username = username_base
        suffix = 1
        while User.objects.filter(username=username).exists():
            suffix += 1
            username = f"{username_base}{suffix}"

        student = User.objects.create_user(
            username=username,
            first_name=first_name,
            last_name=last_name,
            password="studentpass",
            role=2,
        )
        return student, True

    def post(self, request):
        classes_data = request.data.get("classes")
        if not isinstance(classes_data, list) or len(classes_data) == 0:
            return Response(
                {"error": "classes must be a non-empty list."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        created_classes = []
        updated_classes = []
        created_teachers = []
        created_students = []

        try:
            with transaction.atomic():
                for raw_cls in classes_data:
                    class_name = (raw_cls.get("class_name") or "").strip()
                    program = (raw_cls.get("program") or "").strip()
                    schedule = (raw_cls.get("schedule") or "").strip()
                    room = (raw_cls.get("room") or "").strip()
                    existing_class_id = raw_cls.get("existing_class_id")

                    if not all([class_name, program, schedule, room]):
                        raise ValueError(
                            f"Class '{class_name or 'Untitled'}' requires class_name, program, schedule, and room."
                        )

                    teacher_ids = []
                    for t_entry in raw_cls.get("teachers") or []:
                        teacher, was_created = self._resolve_teacher(t_entry)
                        if teacher.id not in teacher_ids:
                            teacher_ids.append(teacher.id)
                        if was_created:
                            created_teachers.append(
                                {"id": teacher.id, "username": teacher.username}
                            )

                    student_ids = []
                    for s_entry in raw_cls.get("students") or []:
                        student, was_created = self._resolve_student(s_entry)
                        if student.id not in student_ids:
                            student_ids.append(student.id)
                        if was_created:
                            created_students.append(
                                {"id": student.id, "username": student.username}
                            )

                    classroom = None
                    if existing_class_id is not None:
                        classroom = Class.objects.filter(class_id=existing_class_id).first()
                    if classroom is None:
                        classroom = Class.objects.filter(
                            class_name__iexact=class_name
                        ).first()

                    mode_data = {
                        "is_assignment_based": raw_cls.get(
                            "is_assignment_based",
                            classroom.is_assignment_based if classroom else True,
                        ),
                        "is_log_based": raw_cls.get(
                            "is_log_based",
                            classroom.is_log_based if classroom else False,
                        ),
                    }
                    mode_serializer = ClassModeSerializer(data=mode_data)
                    mode_serializer.is_valid(raise_exception=True)
                    modes = mode_serializer.validated_data

                    if classroom is not None:
                        classroom.class_name = class_name
                        classroom.program = program
                        classroom.schedule = schedule
                        classroom.room = room
                        classroom.is_assignment_based = modes["is_assignment_based"]
                        classroom.is_log_based = modes["is_log_based"]
                        merged_teachers = _normalize_id_list(classroom.teachers or [])
                        for tid in teacher_ids:
                            if tid not in merged_teachers:
                                merged_teachers.append(tid)
                        merged_students = _normalize_id_list(classroom.students or [])
                        for sid in student_ids:
                            if sid not in merged_students:
                                merged_students.append(sid)
                        classroom.teachers = merged_teachers
                        classroom.students = merged_students
                        classroom.save()
                        updated_classes.append(classroom.class_id)
                    else:
                        classroom = Class.objects.create(
                            class_name=class_name,
                            program=program,
                            schedule=schedule,
                            room=room,
                            teachers=teacher_ids,
                            students=student_ids,
                            status=True,
                            is_assignment_based=modes["is_assignment_based"],
                            is_log_based=modes["is_log_based"],
                        )
                        created_classes.append(classroom.class_id)
        except ValueError as exc:
            return Response(
                {"error": str(exc)},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {
                "created_classes": created_classes,
                "updated_classes": updated_classes,
                "created_teachers": created_teachers,
                "created_students": created_students,
            },
            status=http_status.HTTP_201_CREATED,
        )


class BulkImportUsersView(APIView):
    """
    POST /admin/users/bulk-import/
    Creates or updates Teacher (0), Admin (1), Student (2), and Parent (3)
    users atomically, enforcing case-insensitive username/email collision
    checks and synchronizing parent/child links.
    """

    permission_classes = [IsAdminRole]

    def post(self, request):
        users_data = request.data.get("users")
        if not isinstance(users_data, list) or len(users_data) == 0:
            return Response(
                {"error": "users must be a non-empty list."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        created = []
        updated = []
        parent_links = []

        try:
            with transaction.atomic():
                for raw in users_data:
                    role = raw.get("role")
                    if role not in (0, 1, 2, 3):
                        raise ValueError(f"Invalid role '{role}'.")

                    first_name = (raw.get("first_name") or "").strip()
                    last_name = (raw.get("last_name") or "").strip()
                    username = (raw.get("username") or "").strip()
                    email = (raw.get("email") or "").strip()
                    password = raw.get("password") or ""
                    existing_id = raw.get("existing_id")

                    if not first_name or not last_name:
                        raise ValueError("Every user requires first_name and last_name.")

                    user = None
                    if existing_id is not None:
                        user = User.objects.filter(id=existing_id).first()
                        if user is None:
                            raise ValueError(f"Existing user id={existing_id} not found.")

                    collision = _find_collision_error(
                        username,
                        email,
                        exclude_user_id=user.id if user else None,
                    )
                    if collision:
                        msg = _collision_message(collision)
                        raise ValueError(f"{first_name} {last_name}: {msg}")

                    if user is not None:
                        user.role = role
                        user.first_name = first_name
                        user.last_name = last_name
                        if username:
                            user.username = username
                        if email:
                            user.email = email
                        if password:
                            user.set_password(password)
                        user.save()
                        updated.append(user.id)
                    else:
                        if not username or not email or not password:
                            raise ValueError(
                                f"New user {first_name} {last_name} requires username, email, and password."
                            )
                        user = User.objects.create_user(
                            username=username,
                            email=email,
                            password=password,
                            first_name=first_name,
                            last_name=last_name,
                            role=role,
                        )
                        created.append(user.id)

                    if role == 3:
                        parent_links.append(
                            (
                                user,
                                _normalize_id_list(raw.get("children_ids") or []),
                                raw.get("children_names") or [],
                            )
                        )

                for parent, child_ids, child_names in parent_links:
                    resolved_ids = list(
                        User.objects.filter(id__in=child_ids, role=2).values_list("id", flat=True)
                    )
                    for name in child_names:
                        parts = str(name).strip().split()
                        if len(parts) >= 2:
                            student = (
                                User.objects.filter(
                                    first_name__iexact=parts[0],
                                    last_name__iexact=" ".join(parts[1:]),
                                    role=2,
                                )
                                .order_by("id")
                                .first()
                            )
                            if student and student.id not in resolved_ids:
                                resolved_ids.append(student.id)

                    parent.children = resolved_ids
                    parent.save(update_fields=["children"])

                    for student in User.objects.filter(id__in=resolved_ids, role=2):
                        parents_list = _normalize_id_list(student.parents or [])
                        if parent.id not in parents_list:
                            parents_list.append(parent.id)
                            student.parents = parents_list
                            student.save(update_fields=["parents"])
        except ValueError as exc:
            return Response(
                {"error": str(exc)},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {"created": created, "updated": updated},
            status=http_status.HTTP_201_CREATED,
        )