import datetime

from django.shortcuts import render
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.decorators import api_view
from django.contrib.auth import get_user_model
from .serializers import *
from .serializers import _create_ranges_for_assignment, _create_ranges_for_log
from .models import *
from .attendance import (
    attendance_status,
    normalize_attendance,
    synchronize_attendance,
    unified_attendance_records,
)
from rest_framework import generics
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.generics import ListAPIView
from rest_framework import status
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from django.http import HttpResponse
from django.utils.dateparse import parse_date, parse_datetime
from .reportDocx import DOCX_CONTENT_TYPE, build_trimester_report, build_custom_range_report
from .resolvePages import SURAHS, resolvePages
from django.db import transaction
from rest_framework import status as http_status
User = get_user_model()

LOG_TYPE_MAP = {
    0: 'reading',
    1: 'memorization',
    2: 'review',
}
@api_view(['GET'])
def test(request):
    return Response({"message": "Testing!  Testing!  Message Recived?"})

#Register
class RegisterView(generics.CreateAPIView):
    serializer_class = RegisterSerializer

# Create Classroom
class CreateClassView(generics.CreateAPIView):
    serializer_class = CreateClassSerializer
    permission_classes = [IsAuthenticated]

# Return all Classes of a Teacher
class FilterClasses(APIView):
    def get(self, request):
        permission_classes = [IsAuthenticated]

        teacher_id = request.user.id
        all_classes = Class.objects.all()
        classes = []
        for classroom in all_classes:
            if teacher_id in classroom.teachers:
                classes.append(classroom)
        serializer  = ClassSerializer(classes, many=True)
        return Response(serializer.data)

class CurrentUser(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({
            "first_name": request.user.first_name,
            "last_name": request.user.last_name,
            "email": request.user.email,
            "username": request.user.username,
            "role_id": request.user.role,
        })

class AnnouncementListView(ListAPIView):
    queryset = Announcement.objects.all().order_by("-date")
    serializer_class = AnnouncementSerializer


class StudentListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, class_id):
        classroom = get_object_or_404(Class, class_id=class_id)
        student_ids = classroom.students or []

        students = User.objects.filter(
            id__in=student_ids, 
            role=2
        )

        serializer = StudentSerializer(students, many=True)
        return Response(serializer.data)


def _require_log_class(classroom):
    if not classroom.is_log_based:
        raise ValidationError({"class_id": "Logs are not enabled for this class."})


def _require_assignment_class(classroom):
    if not classroom.is_assignment_based:
        raise ValidationError(
            {"class_id": "Assignments are not enabled for this class."}
        )


class CreateLogView(generics.CreateAPIView):
    serializer_class = CreateLogSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        log = serializer.save()
        return Response({"id": log.log_id}, status=status.HTTP_201_CREATED)


class ClassLogsView(generics.GenericAPIView):
    """GET /class_logs/<class_id>/?date=YYYY-MM-DD (defaults to today)."""

    def get(self, request, class_id, *args, **kwargs):
        classroom = get_object_or_404(Class, class_id=class_id)
        _require_log_class(classroom)
        date_str = request.query_params.get("date")
        try:
            target_date = (
                datetime.date.fromisoformat(date_str) if date_str else timezone.localdate()
            )
        except ValueError:
            return Response(
                {"error": "date must be in YYYY-MM-DD format"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        logs = (
            Log.objects.filter(logged_by=classroom, date=target_date)
            .prefetch_related("ranges")
            .order_by("student_id", "-log_id")
        )
        attendance_by_student = {
            record["student_id"]: record
            for record in unified_attendance_records(
                classroom_id=classroom.class_id, date=target_date
            )
        }
        payload = [
            {
                "id": log.log_id,
                "log_id": log.log_id,
                "student_id": log.student_id,
                "class_id": log.logged_by_id,
                "date": log.date.isoformat(),
                "attendance": attendance_by_student.get(log.student_id, {}).get(
                    "attendance_code", log.attendance
                ),
                "behavior": log.behavior,
                "comments": log.comments or "",
                "ranges": [_serialize_range(r) for r in log.ranges.all()],
            }
            for log in logs
        ]
        return Response(payload, status=status.HTTP_200_OK)


class UpdateLogView(generics.GenericAPIView):
    def post(self, request, *args, **kwargs):
        instance = get_object_or_404(Log, log_id=request.data.get("log_id"))
        _require_log_class(instance.logged_by)

        attendance_code = None
        if "attendance" in request.data and request.data["attendance"] is not None:
            try:
                attendance_code = normalize_attendance(request.data["attendance"])
            except ValueError:
                raise ValidationError({"attendance": "Invalid attendance value."})
            instance.attendance = attendance_code
        if "behavior" in request.data:
            instance.behavior = request.data.get("behavior")
        if "comments" in request.data:
            instance.comments = request.data.get("comments") or ""

        ranges_data = request.data.get("ranges")
        with transaction.atomic():
            instance.save()
            if ranges_data is not None:
                range_serializer = QuranRangeSerializer(data=ranges_data, many=True)
                range_serializer.is_valid(raise_exception=True)
                QuranRange.objects.filter(log=instance).delete()
                _create_ranges_for_log(instance, range_serializer.validated_data)
            if attendance_code is not None:
                synchronize_attendance(
                    student=instance.student,
                    classroom=instance.logged_by,
                    date=instance.date,
                    attendance=attendance_code,
                )

        return Response({"id": instance.log_id}, status=status.HTTP_200_OK)


class DeleteLogView(generics.GenericAPIView):
    """Delete a daily log without deleting shared attendance.

    ``Attendance_Log`` is the canonical attendance representation and may have
    been written independently through Quick Attendance.  Deleting a log removes
    that log and its ranges only; it must not discard a separate attendance
    write.  Reads can still fall back to another surviving log when no canonical
    attendance row exists.
    """

    def post(self, request, *args, **kwargs):
        instance = get_object_or_404(Log, log_id=request.data.get("log_id"))
        _require_log_class(instance.logged_by)
        log_id = instance.log_id
        instance.delete()
        return Response({"id": log_id}, status=status.HTTP_200_OK)


class GetLogsView(generics.GenericAPIView):
    """GET /get_logs/?class_id=<id>[&date=YYYY-MM-DD], grouped by student."""

    def get(self, request, *args, **kwargs):
        class_id = request.query_params.get("class_id")
        if not class_id:
            return Response({"error": "class_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        classroom = get_object_or_404(Class, class_id=class_id)
        _require_log_class(classroom)

        date_str = request.query_params.get("date")
        logs_qs = Log.objects.filter(logged_by=classroom).select_related("student")
        if date_str:
            try:
                logs_qs = logs_qs.filter(date=datetime.date.fromisoformat(date_str))
            except ValueError:
                return Response(
                    {"error": "date must be in YYYY-MM-DD format"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        logs = list(logs_qs)
        attendance_by_key = {
            (record["student_id"], record["date"]): record
            for record in unified_attendance_records(classroom_id=classroom.class_id)
        }
        ranges = QuranRange.objects.filter(log__in=logs).select_related("log")
        sorted_ranges = {log.log_id: [] for log in logs}
        for range_obj in ranges:
            sorted_ranges[range_obj.log_id].append(_serialize_range(range_obj))

        result = {}
        for log in logs:
            attendance_code = attendance_by_key.get(
                (log.student_id, log.date), {}
            ).get("attendance_code", log.attendance)
            payload = {
                "id": log.log_id,
                "log_id": log.log_id,
                "date": log.date.isoformat(),
                "attendance": attendance_code,
                "behavior": log.behavior,
                "comments": log.comments or "",
                "ranges": sorted_ranges.get(log.log_id, []),
            }
            if attendance_code != 0:
                payload = {
                    "id": log.log_id,
                    "log_id": log.log_id,
                    "date": log.date.isoformat(),
                    "attendance": attendance_code,
                }
            result.setdefault(log.student_id, []).append(payload)

        return Response(result, status=status.HTTP_200_OK)


class CreateAssignmentView(generics.CreateAPIView):
    serializer_class = CreateAssignmentSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        assignment = serializer.save()
        return Response({"id": assignment.assignment_id}, status=status.HTTP_201_CREATED)

class UpdateAssignmentView(generics.GenericAPIView):
    """POST /update_assignment/ — partial update of an assignment.

    Accepts `assignment_id` plus any of `assignment_type`, `date_assigned`,
    `date_due`, `completed`, `score`, `weight`. When `ranges` is sent, the
    assignment's QuranRange rows are replaced.
    """

    def post(self, request, *args, **kwargs):
        assignment = get_object_or_404(
            Assignment, assignment_id=request.data.get("assignment_id")
        )
        _require_assignment_class(assignment.classroom)

        for field in ("date_assigned", "date_due"):
            value = request.data.get(field)
            if value is None:
                continue
            parsed = parse_date(str(value))
            if parsed is None:
                raise ValidationError({field: "Must be a date in YYYY-MM-DD format."})
            setattr(assignment, field, parsed)

        if request.data.get("assignment_type") is not None:
            assignment.assignment_type = request.data["assignment_type"]

        if "completed" in request.data:
            assignment.completed = bool(request.data["completed"])

        if "score" in request.data:
            score = request.data["score"]
            if score is not None:
                try:
                    score = int(score)
                except (TypeError, ValueError):
                    raise ValidationError({"score": "Must be an integer between 0 and 100."})
                if not (0 <= score <= 100):
                    raise ValidationError({"score": "Must be between 0 and 100."})
            assignment.score = score

        if "weight" in request.data:
            weight = request.data["weight"]
            try:
                weight = int(weight)
            except (TypeError, ValueError):
                raise ValidationError({"weight": "Must be an integer."})
            if weight < 0:
                raise ValidationError({"weight": "Must be zero or greater."})
            assignment.weight = weight

        errors = {}
        if assignment.date_due < assignment.date_assigned:
            errors["date_due"] = "Due date must be on or after the assigned date."
        ranges_data = request.data.get("ranges")
        if ranges_data is not None and assignment.assignment_type != "QuranRange":
            errors["ranges"] = "Ranges can only be attached to a 'QuranRange' assignment."
        if errors:
            raise ValidationError(errors)

        with transaction.atomic():
            if ranges_data is not None:
                range_serializer = QuranRangeSerializer(data=ranges_data, many=True)
                range_serializer.is_valid(raise_exception=True)
                # Replace existing ranges only when ranges are explicitly sent
                QuranRange.objects.filter(assignment=assignment).delete()
                _create_ranges_for_assignment(assignment, range_serializer.validated_data)
                # Re-score from the new ranges unless an explicit score was sent.
                if "score" not in request.data:
                    assignment.score = _compute_quran_score(assignment)
            elif "completed" in request.data and "score" not in request.data:
                # Completing an assignment should refresh its score from the
                # graded ranges unless an explicit score was provided.
                if assignment.assignment_type == "QuranRange":
                    assignment.score = _compute_quran_score(assignment)
            assignment.save()

        return Response(_serialize_assignment(assignment), status=status.HTTP_200_OK)


class GradeRangeView(generics.GenericAPIView):
    """POST /grade_range/ — set pass/fail on a single QuranRange.

    Accepts `range_id` plus `passed` (true/false/null). Once every range on an
    assignment has been graded (passed is no longer null), the assignment is
    automatically marked completed.
    """

    def post(self, request, *args, **kwargs):
        quran_range = get_object_or_404(QuranRange, id=request.data.get("range_id"))
        if quran_range.assignment is None:
            raise ValidationError({"range_id": "This range belongs to a log, not an assignment."})
        _require_assignment_class(quran_range.assignment.classroom)

        if "passed" not in request.data:
            raise ValidationError({"passed": "This field is required."})
        passed = request.data["passed"]
        if passed is not None:
            passed = bool(passed)
        quran_range.passed = passed
        quran_range.save(update_fields=["passed"])

        assignment = quran_range.assignment
        # Auto-complete when every range has a grade; un-complete if any range
        # is left ungraded (passed is null).
        ranges = assignment.quran_ranges.all()
        if ranges.count() > 0 and ranges.exclude(passed=None).count() == ranges.count():
            assignment.completed = True
        else:
            assignment.completed = False
        # Score = percentage of assigned ayahs that have passed.
        assignment.score = _compute_quran_score(assignment)
        assignment.save(update_fields=["completed", "score"])

        return Response(
            _serialize_assignment(assignment),
            status=status.HTTP_200_OK,
        )


class DeleteAssignmentView(generics.GenericAPIView):
    def post(self, request, *args, **kwargs):
        assignment = get_object_or_404(
            Assignment, assignment_id=request.data.get("assignment_id")
        )
        _require_assignment_class(assignment.classroom)
        assignment_id = assignment.assignment_id

        assignment.delete()

        return Response({"id": assignment_id}, status=status.HTTP_200_OK)

def _compute_quran_score(assignment):
    """Score = percentage of assigned ayahs that have passed.

    Only counts ranges whose `passed` is True in the numerator; every range
    (passed or not) contributes its full ayah count to the denominator.
    Returns None when the assignment has no ayah ranges.
    """
    ranges = list(assignment.quran_ranges.all())
    if not ranges:
        return None

    total = sum(max(r.ayah_final - r.ayah_init + 1, 0) for r in ranges)
    if total <= 0:
        return None

    passed = sum(
        max(r.ayah_final - r.ayah_init + 1, 0)
        for r in ranges
        if r.passed is True
    )
    return round((passed / total) * 100)


def _serialize_assignment(assignment):
    return {
        "id": assignment.assignment_id,
        "assignment_id": assignment.assignment_id,
        "student_id": assignment.student_id,
        "class_id": assignment.classroom_id,
        "assignment_type": assignment.assignment_type,
        "date_assigned": assignment.date_assigned.isoformat(),
        "date_due": assignment.date_due.isoformat(),
        "completed": assignment.completed,
        "score": assignment.score,
        "weight": assignment.weight,
        "ranges": [_serialize_range(r) for r in assignment.quran_ranges.all()],
    }

class ClassAssignmentsView(generics.GenericAPIView):
    """GET /class_assignments/<int:class_id>/?date=YYYY-MM-DD — assignments for a
    class on a given date (defaults to today)."""

    def get(self, request, class_id, *args, **kwargs):
        classroom = get_object_or_404(Class, class_id=class_id)
        _require_assignment_class(classroom)
        date_str = request.query_params.get("date")
        target_date = (
            datetime.date.fromisoformat(date_str)
            if date_str
            else timezone.localdate()
        )

        assignments = (
            Assignment.objects.filter(classroom_id=class_id, date_assigned=target_date)
            .prefetch_related("quran_ranges")
            .order_by("student_id", "-assignment_id")
        )

        payload = [_serialize_assignment(assignment) for assignment in assignments]
        return Response(payload, status=status.HTTP_200_OK)

class GetAssignmentsView(generics.GenericAPIView):
    """GET /get_assignments/?class_id=<id>[&student_id=<id>][&date=YYYY-MM-DD] —
    assignments for a class grouped by student id. Optionally filter to a single
    student."""

    def get(self, request, *args, **kwargs):
        class_id = request.query_params.get("class_id")
        if not class_id:
            return Response({"error": "class_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        classroom = get_object_or_404(Class, class_id=class_id)
        _require_assignment_class(classroom)

        assignments_qs = Assignment.objects.filter(classroom_id=class_id)
        student_id = request.query_params.get("student_id")
        if student_id:
            assignments_qs = assignments_qs.filter(student_id=student_id)
        date_str = request.query_params.get("date")
        if date_str:
            assignments_qs = assignments_qs.filter(
                date_assigned=datetime.date.fromisoformat(date_str)
            )

        result = {}
        for assignment in assignments_qs.prefetch_related("quran_ranges").order_by(
            "date_due", "-assignment_id"
        ):
            result.setdefault(assignment.student_id, []).append(
                _serialize_assignment(assignment)
            )

        return Response(result, status=status.HTTP_200_OK)

class LogAttendanceView(generics.CreateAPIView):
    """POST /log_attendance/ — record shared attendance for a student/day."""

    serializer_class = LogAttendanceSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        attendance_log = serializer.save()
        return Response(
            serializer.to_representation(attendance_log),
            status=status.HTTP_201_CREATED,
        )


class GetAttendanceView(generics.GenericAPIView):
    """GET /attendance/?class_id=<id>[&date=YYYY-MM-DD][&student_id=<id>] —
    attendance records for a class on a date (defaults to today), grouped by
    student id."""

    def get(self, request, *args, **kwargs):
        class_id = request.query_params.get("class_id")
        if not class_id:
            return Response({"error": "class_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        classroom = get_object_or_404(Class, class_id=class_id)
        _require_assignment_class(classroom)

        date_str = request.query_params.get("date")
        try:
            target_date = (
                datetime.date.fromisoformat(date_str) if date_str else timezone.localdate()
            )
        except ValueError:
            return Response(
                {"error": "date must be in YYYY-MM-DD format"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        student_id = request.query_params.get("student_id")
        records = unified_attendance_records(
            classroom_id=class_id,
            student_id=int(student_id) if student_id else None,
            date=target_date,
        )
        result = {
            str(record["student_id"]): {
                "attendance_log_id": record["attendance_log_id"],
                "log_id": record["log_id"],
                "student_id": record["student_id"],
                "classroom_id": record["classroom_id"],
                "attendance": record["attendance"],
                "date": record["date"].isoformat(),
            }
            for record in records
        }

        return Response(result, status=status.HTTP_200_OK)

class ReportCardListCreateView(generics.ListCreateAPIView):
    def get_serializer_class(self):
        if self.request.method == "POST":
            return CreateReportCardSerializer
        return ReportCardSerializer
 
    def get_queryset(self):
        queryset = Report_Card.objects.all()
 
        if self.request.method == "GET":
            student_id = self.request.query_params.get("student")
            if not student_id:
                raise ValidationError({"student": "This query parameter is required."})
            queryset = queryset.filter(student_id=student_id)
 
            trimester = self.request.query_params.get("trimester")
            if trimester:
                queryset = queryset.filter(trimester=trimester)
 
        return queryset.order_by("-date")
 
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        report_card = serializer.save()
        return Response({"id": report_card.id}, status=status.HTTP_201_CREATED)
 

 
def _docx_response(content, filename):
    response = HttpResponse(content, content_type=DOCX_CONTENT_TYPE)
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    # Lets the web portal read the filename on cross-origin downloads.
    response["Access-Control-Expose-Headers"] = "Content-Disposition"
    return response


class ReportCardDocxView(APIView):
    """GET /api/report-card/<id>/docx/ — trimester report card as .docx."""
    def get(self, request, id):
        report_card = get_object_or_404(
            Report_Card.objects.select_related("student", "classroom"), id=id)
        content, filename = build_trimester_report(report_card)
        return _docx_response(content, filename)


class CustomRangeReportDocxView(APIView):
    """
    GET /api/report/custom/docx/?student=<id>&classroom=<id>&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD
    Progress summary for an arbitrary date range as .docx.
    """
    def get(self, request):
        params = request.query_params
        errors = {}
        for field in ("student", "start_date", "end_date"):
            if not params.get(field):
                errors[field] = "This query parameter is required."
        if errors:
            raise ValidationError(errors)

        start_date = parse_date(params["start_date"])
        end_date = parse_date(params["end_date"])
        if start_date is None or end_date is None:
            raise ValidationError({"date": "Dates must be in YYYY-MM-DD format."})
        if start_date > end_date:
            raise ValidationError({"end_date": "End date must be on or after the start date."})

        student = get_object_or_404(User, id=params["student"])
        classroom = None
        if params.get("classroom"):
            classroom = get_object_or_404(Class, class_id=params["classroom"])

        content, filename = build_custom_range_report(student, classroom, start_date, end_date)
        return _docx_response(content, filename)

def _serialize_range(range_obj):
    return {
        "id": range_obj.id,
        "surah": range_obj.surah,
        "ayah_init": range_obj.ayah_init,
        "ayah_final": range_obj.ayah_final,
        "passed": range_obj.passed,
        "log_type": LOG_TYPE_MAP.get(range_obj.log_type, "unknown"),
    }


class CreateClassAccounts(APIView):
     def post(self, request): 
        first_names = self.request.data.get("first_names") 
        last_names = self.request.data.get("last_names") 
        emails = self.request.data.get("emails") 
        class_name = self.request.data.get("class_name") 
        
        program = self.request.data.get("program") 
        schedule = self.request.data.get("schedule") 
        room = self.request.data.get("room") 

        teacher =  request.user
        
        classroom = Class.objects.create(class_name = class_name, teachers = [teacher.id], program = program, schedule = schedule, room = room, status = True) 
        results = {"created": []}
        students = []
        for i in range(len(first_names)): 
            first_name = first_names[i] 
            last_name = last_names[i] 
            email = emails[i] 
            username = f"{first_name}{last_name}" 
            password = "studentpass" 
            role_obj = 2
            if User.objects.filter(username = first_name + last_name).exists():
                user = User.objects.get(username = first_name + last_name)
            else:
                user = User.objects.create_user(username = first_name + last_name, first_name = first_name, last_name = last_name, email = email, password = password, role = role_obj)
            students.append(user.id)
            results["created"].append( {"username":username, "student_id":user.id}) 
        classroom.students = students
        classroom.save()

        return Response(results, status=status.HTTP_201_CREATED)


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


class CreateClassAccountsView(APIView):
    """
    POST /create_class_accounts/
    Creates a new Class (rejecting duplicate class_name case-insensitively),
    attaches existing/new teachers, and enrolls existing + newly created students.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        class_name = (request.data.get("class_name") or "").strip()
        program = (request.data.get("program") or "").strip()
        schedule = (request.data.get("schedule") or "").strip()
        room = (request.data.get("room") or "").strip()

        if not all([class_name, program, schedule, room]):
            return Response(
                {"error": "class_name, program, schedule, and room are required."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        # Reject duplicate class names (case-insensitive)
        if Class.objects.filter(class_name__iexact=class_name).exists():
            return Response(
                {"error": "A class with this name already exists."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        mode_serializer = ClassModeSerializer(data=request.data)
        mode_serializer.is_valid(raise_exception=True)
        modes = mode_serializer.validated_data

        raw_teacher_ids = _normalize_id_list(request.data.get("teacher_ids", []))
        raw_existing_student_ids = _normalize_id_list(
            request.data.get("existing_student_ids", [])
        )
        first_names = request.data.get("first_names") or []
        last_names = request.data.get("last_names") or []
        emails = request.data.get("emails")
        if emails is None:
            # Student email remains optional for compatibility with the original
            # class/account flow, which only collected names.
            emails = [""] * len(first_names)
        elif not isinstance(emails, list):
            return Response(
                {"error": "emails must be a list."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if len(first_names) != len(last_names) or len(first_names) != len(emails):
            return Response(
                {"error": "first_names, last_names, and emails must have the same length."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        valid_teacher_ids = list(
            User.objects.filter(id__in=raw_teacher_ids, role=0).values_list("id", flat=True)
        )
        ordered_teacher_ids = [tid for tid in raw_teacher_ids if tid in set(valid_teacher_ids)]

        valid_student_ids = list(
            User.objects.filter(id__in=raw_existing_student_ids, role=2).values_list(
                "id", flat=True
            )
        )
        student_ids = [sid for sid in raw_existing_student_ids if sid in set(valid_student_ids)]

        # Validate all new-student emails before creating anything.  Blank
        # emails retain the legacy student-account behavior and are not
        # treated as collisions with one another.
        student_email_errors = {}
        seen_emails = set()
        for index, raw_email in enumerate(emails):
            email = str(raw_email or "").strip()
            if not email:
                continue
            normalized_email = email.lower()
            if (
                normalized_email in seen_emails
                or User.objects.filter(email__iexact=email).exists()
            ):
                student_email_errors.setdefault(index, {})["email"] = [
                    "That email is already in use."
                ]
            else:
                seen_emails.add(normalized_email)

        if student_email_errors:
            return Response(
                {
                    "error": "One or more student emails are already in use.",
                    "errors": {"students": student_email_errors},
                },
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        created_students = []

        with transaction.atomic():
            for index, (raw_first, raw_last, raw_email) in enumerate(
                zip(first_names, last_names, emails)
            ):
                first = (raw_first or "").strip()
                last = (raw_last or "").strip()
                email = str(raw_email or "").strip()
                if not first or not last:
                    continue

                username_base = f"{first}{last}"
                username = username_base
                suffix = 1
                while User.objects.filter(username=username).exists():
                    suffix += 1
                    username = f"{username_base}{suffix}"

                student = User.objects.create_user(
                    username=username,
                    first_name=first,
                    last_name=last,
                    email=email,
                    password="studentpass",
                    role=2,
                )
                if student.id not in student_ids:
                    student_ids.append(student.id)
                created_students.append(
                    {
                        "student_id": student.id,
                        "username": username,
                        "email": student.email,
                    }
                )

            classroom = Class.objects.create(
                class_name=class_name,
                program=program,
                schedule=schedule,
                room=room,
                teachers=ordered_teacher_ids,
                students=student_ids,
                status=True,
                is_assignment_based=modes["is_assignment_based"],
                is_log_based=modes["is_log_based"],
            )

        return Response(
            {
                "class_id": classroom.class_id,
                "teachers": classroom.teachers,
                "students": classroom.students,
                "is_assignment_based": classroom.is_assignment_based,
                "is_log_based": classroom.is_log_based,
                "class_type": classroom.class_type,
                "created": created_students,
            },
            status=http_status.HTTP_201_CREATED,
        )
def _range_pages(range_obj):
    """Mushaf pages (Madani 604-page mushaf) covered by a QuranRange."""
    try:
        return resolvePages.surahToPages(
            range_obj.surah, range_obj.ayah_init, range_obj.ayah_final
        )
    except (ValueError, TypeError):
        return []


def _compute_unified_student_stats(student_id, classroom):
    """Combine enabled activity streams into one flat statistics payload."""
    assignments = []
    logs = []
    if classroom.is_assignment_based:
        assignments = list(
            Assignment.objects.filter(student_id=student_id, classroom=classroom)
            .prefetch_related("quran_ranges")
        )
    if classroom.is_log_based:
        logs = list(
            Log.objects.filter(student_id=student_id, logged_by=classroom)
            .prefetch_related("ranges")
        )

    # Attendance is shared across modes.  The helper returns one latest value
    # per day, so a quick-attendance write and a log write cannot double count.
    attendance_records = unified_attendance_records(
        student_id=student_id,
        classroom_id=classroom.class_id,
        include_logs=classroom.is_log_based,
    )
    total_records = len(attendance_records)
    present_or_excused = sum(
        1 for record in attendance_records if record["attendance_code"] in (0, 2)
    )
    absences = sum(
        1 for record in attendance_records if record["attendance_code"] == 1
    )
    attendance_pct = (
        round(((present_or_excused / total_records) * 100), 1)
        if total_records
        else None
    )
    unexcused_absence_pct = (
        round((absences / total_records) * 100, 1) if total_records else None
    )

    scores = [a.score for a in assignments if a.score is not None]
    avg_score = round(sum(scores) / len(scores), 1) if scores else None
    behaviors = [log.behavior for log in logs if log.behavior is not None]
    avg_behavior = round(sum(behaviors) / len(behaviors), 1) if behaviors else None

    ranges = []
    if classroom.is_assignment_based:
        ranges.extend(
            range_obj
            for assignment in assignments
            for range_obj in assignment.quran_ranges.all()
        )
    if classroom.is_log_based:
        ranges.extend(
            range_obj for log in logs for range_obj in log.ranges.all()
        )

    memorized_page_set = set()
    reviewed_pages = 0
    for range_obj in ranges:
        # Log ranges must obey the same passed rule as assignment ranges.
        if range_obj.passed is not True:
            continue
        pages = _range_pages(range_obj)
        if range_obj.log_type == 1:
            # A page memorized in several sessions is still one memorized page.
            memorized_page_set.update(pages)
        elif range_obj.log_type == 2:
            # Review is a session total: duplicate/overlapping passed ranges
            # intentionally count again.
            reviewed_pages += len(pages)

    return {
        "assignment_count": len(assignments),
        "log_count": len(logs),
        "attendance_count": total_records,
        "attendance_pct": attendance_pct,
        "unexcused_absence_pct": unexcused_absence_pct,
        "avg_score": avg_score,
        "avg_behavior": avg_behavior,
        "memorized_pages": len(memorized_page_set),
        "reviewed_pages": reviewed_pages,
    }


def compute_student_stats(student_id, class_id):
    """Return one unified set of student statistics for every class mode."""
    classroom = get_object_or_404(Class, class_id=class_id)
    result = {
        "student_id": student_id,
        "class_id": class_id,
        "class_type": classroom.class_type,
        "is_assignment_based": classroom.is_assignment_based,
        "is_log_based": classroom.is_log_based,
    }
    result.update(_compute_unified_student_stats(student_id, classroom))
    return result


class StudentClassStatsView(generics.GenericAPIView):
    """GET /stats/student/?student_id=<id>&class_id=<id>"""

    def get(self, request, *args, **kwargs):
        student_id = request.query_params.get("student_id")
        class_id = request.query_params.get("class_id")

        if not student_id or not class_id:
            return Response(
                {"error": "Both student_id and class_id are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        get_object_or_404(User, id=student_id)
        get_object_or_404(Class, class_id=class_id)

        stats = compute_student_stats(int(student_id), int(class_id))
        return Response(stats, status=status.HTTP_200_OK)

def _parse_iso_datetime(value):
    if value is None:
        return None
    if hasattr(value, "tzinfo"):
        return value
    if isinstance(value, str):
        return parse_datetime(value)
    return None


def _serialize_availability(slot):
    return {
        "id": slot.id,
        "user_id": slot.user_id,
        "start_time": slot.start_time.isoformat(),
        "end_time": slot.end_time.isoformat(),
        "is_booked": slot.is_booked,
    }


def _has_overlap(user, start_time, end_time, exclude_id=None):
    qs = Availability.objects.filter(
        user=user,
        start_time__lt=end_time,
        end_time__gt=start_time,
    )
    if exclude_id is not None:
        qs = qs.exclude(id=exclude_id)
    return qs.exists()


class ConferenceAvailabilityListCreateView(APIView):
    """
    GET  /api/conference/availability/          -> list availability slots
         Optional query params:
           ?user_id=<int>   (defaults to current user unless ?all=true for staff/admin)
           ?all=true        (optional filter to browse slots across teachers/users)
    POST /api/conference/availability/          -> create one or multiple slots
         Payload (single): { "start_time": "...", "end_time": "..." }
         Payload (batch):  { "slots": [ { "start_time": "...", "end_time": "..." }, ... ] }
    """
    #permission_classes = [IsAuthenticated]

    def get(self, request):
        user_id = request.query_params.get("user_id")
        show_all = request.query_params.get("all", "").lower() == "true"

        if user_id:
            target_user = get_object_or_404(User, id=user_id)
            qs = Availability.objects.filter(user=target_user)
        elif show_all:
            qs = Availability.objects.select_related("user").all()
        else:
            qs = Availability.objects.filter(user=request.user)

        return Response(
            [_serialize_availability(slot) for slot in qs],
            status=status.HTTP_200_OK,
        )

    def post(self, request):
        raw_slots = request.data.get("slots")
        if raw_slots is None:
            raw_slots = [request.data]

        if not isinstance(raw_slots, list) or len(raw_slots) == 0:
            return Response(
                {"error": "Provide start_time and end_time, or a non-empty 'slots' list."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        parsed_slots = []
        for idx, item in enumerate(raw_slots):
            if not isinstance(item, dict):
                return Response(
                    {"error": f"Slot at index {idx} must be an object."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            start_dt = _parse_iso_datetime(item.get("start_time"))
            end_dt = _parse_iso_datetime(item.get("end_time"))

            if not start_dt or not end_dt:
                return Response(
                    {"error": f"Slot at index {idx} requires valid ISO 'start_time' and 'end_time'."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if end_dt <= start_dt:
                return Response(
                    {"error": f"Slot at index {idx}: 'end_time' must be after 'start_time'."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Check overlap against existing DB slots and earlier slots in this batch
            if _has_overlap(request.user, start_dt, end_dt):
                return Response(
                    {"error": f"Slot at index {idx} overlaps with an existing availability slot."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            for prev_start, prev_end in parsed_slots:
                if prev_start < end_dt and prev_end > start_dt:
                    return Response(
                        {"error": f"Slot at index {idx} overlaps with another slot in the request."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            parsed_slots.append((start_dt, end_dt))

        created = [
            Availability.objects.create(
                user=request.user,
                start_time=start_dt,
                end_time=end_dt,
                is_booked=False,
            )
            for start_dt, end_dt in parsed_slots
        ]

        payload = [_serialize_availability(slot) for slot in created]
        return Response(
            payload[0] if "slots" not in request.data else {"created": payload},
            status=status.HTTP_201_CREATED,
        )


class ConferenceAvailabilityDetailView(APIView):
    """
    PATCH  /api/conference/availability/<int:slot_id>/  -> update start_time / end_time
    DELETE /api/conference/availability/<int:slot_id>/  -> remove an unbooked availability slot
    """
    #permission_classes = [IsAuthenticated]

    def _get_owned_slot(self, request, slot_id):
        slot = get_object_or_404(Availability, id=slot_id)
        is_admin = getattr(request.user, "role", None) == 1 or request.user.is_staff
        if slot.user_id != request.user.id and not is_admin:
            return None, Response(
                {"error": "You do not have permission to modify this availability slot."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return slot, None

    def patch(self, request, slot_id):
        slot, err_response = self._get_owned_slot(request, slot_id)
        if err_response:
            return err_response

        if slot.is_booked:
            return Response(
                {"error": "Cannot modify a slot that is already booked."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        new_start = (
            _parse_iso_datetime(request.data["start_time"])
            if "start_time" in request.data
            else slot.start_time
        )
        new_end = (
            _parse_iso_datetime(request.data["end_time"])
            if "end_time" in request.data
            else slot.end_time
        )

        if not new_start or not new_end:
            return Response(
                {"error": "Invalid 'start_time' or 'end_time' format."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if new_end <= new_start:
            return Response(
                {"error": "'end_time' must be after 'start_time'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if _has_overlap(slot.user, new_start, new_end, exclude_id=slot.id):
            return Response(
                {"error": "Updated time range overlaps with another availability slot."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        slot.start_time = new_start
        slot.end_time = new_end
        slot.save(update_fields=["start_time", "end_time"])

        return Response(_serialize_availability(slot), status=status.HTTP_200_OK)

    def delete(self, request, slot_id):
        slot, err_response = self._get_owned_slot(request, slot_id)
        if err_response:
            return err_response

        if slot.is_booked:
            return Response(
                {"error": "Cannot delete a slot that is already booked."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        slot.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

class ClassAverageStatsView(generics.GenericAPIView):
    """GET /stats/class/<int:class_id>/"""

    def get(self, request, class_id, *args, **kwargs):
        classroom = get_object_or_404(Class, class_id=class_id)
        student_ids = list(classroom.students or [])
        active_ids = []

        if classroom.is_assignment_based:
            active_ids.extend(
                Assignment.objects.filter(classroom=classroom)
                .values_list("student_id", flat=True)
                .distinct()
            )
        if classroom.is_log_based:
            active_ids.extend(
                Log.objects.filter(logged_by=classroom)
                .values_list("student_id", flat=True)
                .distinct()
            )
        # Attendance is a shared stream, not an assignment-only stream.
        active_ids.extend(
            record["student_id"]
            for record in unified_attendance_records(
                classroom_id=classroom.class_id,
                include_logs=classroom.is_log_based,
            )
        )

        all_student_ids = list(dict.fromkeys([*student_ids, *active_ids]))
        per_student = [compute_student_stats(sid, class_id) for sid in all_student_ids]

        def _average(values):
            values = [v for v in values if v is not None]
            return round(sum(values) / len(values), 1) if values else None

        active = [
            s for s in per_student
            if s["assignment_count"] > 0
            or s["attendance_count"] > 0
            or s["log_count"] > 0
        ]

        # One flat set of averages is used for assignment, log, and hybrid
        # classes.  Missing score/behavior/attendance values are omitted from
        # their respective averages; page averages include active zero values.
        result = {
            "class_id": class_id,
            "class_type": classroom.class_type,
            "is_assignment_based": classroom.is_assignment_based,
            "is_log_based": classroom.is_log_based,
            "student_count": len(all_student_ids),
            "active_student_count": len(active),
            "avg_unexcused_absence_pct": _average(
                [s["unexcused_absence_pct"] for s in active]
            ),
            "avg_memorized_pages": _average(
                [s["memorized_pages"] for s in active]
            ),
            "avg_reviewed_pages": _average(
                [s["reviewed_pages"] for s in active]
            ),
            "avg_behavior": _average([s["avg_behavior"] for s in active]),
            "avg_score": _average([s["avg_score"] for s in active]),
        }

        return Response(result, status=status.HTTP_200_OK)

# ── Parent portal ────────────────────────────────────────────────────────────

def _is_parent_of(parent_user, student_id):
    """True if `parent_user` is linked to `student_id` as a parent.

    Checks both directions — the parent's `children` list and the student's
    `parents` list — since either may be the one that was filled in.
    Avoids JSONField __contains queries, whose support varies by database.
    """
    if parent_user is None or parent_user.id is None:
        return False
    student = User.objects.filter(id=student_id).first()
    if student is None:
        return False
    if student_id in (parent_user.children or []):
        return True
    return parent_user.id in (student.parents or [])


def _children_of(parent_user):
    """IDs of students linked to `parent_user` as children (both directions)."""
    child_ids = set(parent_user.children or [])
    for student in User.objects.filter(role=2):
        if parent_user.id in (student.parents or []):
            child_ids.add(student.id)
    return sorted(child_ids)


class ParentChildrenView(APIView):
    """GET /parent/children/ — the logged-in parent's children, each with the
    classes they're in and per-class stats (same shape as /stats/student/)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        child_ids = _children_of(request.user)
        children = list(User.objects.filter(id__in=child_ids, role=2))
        if not children:
            return Response([], status=status.HTTP_200_OK)

        # class_id -> set of enrolled student ids (built once, in Python —
        # JSONField __contains support varies by database backend).
        enrolled_by_class = {}
        for classroom in Class.objects.all():
            enrolled_by_class[classroom.class_id] = set(classroom.students or [])

        # Also surface classes where each child has activity in an enabled mode,
        # even if they were dropped from the class's students list.  Canonical
        # attendance is shared; disabled assignment/log records are not activity.
        child_ids = [child.id for child in children]
        active_class_ids = {child_id: set() for child_id in child_ids}
        activity_queries = (
            (
                Assignment.objects.filter(
                    student_id__in=child_ids,
                    classroom__is_assignment_based=True,
                ),
                "classroom_id",
            ),
            (Attendance_Log.objects.filter(student_id__in=child_ids), "classroom_id"),
            (
                Log.objects.filter(
                    student_id__in=child_ids,
                    logged_by__is_log_based=True,
                ),
                "logged_by_id",
            ),
        )
        for activity_qs, class_field in activity_queries:
            activity = activity_qs.values_list(class_field, "student_id")
            for class_id, student_id in activity:
                active_class_ids[student_id].add(class_id)

        classes_by_id = {c.class_id: c for c in Class.objects.all()}

        payload = []
        for child in children:
            class_ids = {
                cid
                for cid, student_ids in enrolled_by_class.items()
                if child.id in student_ids
            } | active_class_ids[child.id]

            classes = []
            for class_id in sorted(class_ids):
                classroom = classes_by_id.get(class_id)
                if classroom is None:
                    continue
                classes.append(
                    {
                        "class_id": classroom.class_id,
                        "class_name": classroom.class_name,
                        "class_type": classroom.class_type,
                        "is_assignment_based": classroom.is_assignment_based,
                        "is_log_based": classroom.is_log_based,
                        "stats": compute_student_stats(child.id, class_id),
                    }
                )

            payload.append(
                {
                    "id": child.id,
                    "first_name": child.first_name,
                    "last_name": child.last_name,
                    "classes": classes,
                }
            )

        return Response(payload, status=status.HTTP_200_OK)


class ParentNotificationSettingsView(APIView):
    """GET /parent/notification_settings/ — and PUT/PATCH to update — the
    logged-in parent's email notification preferences.

    Preferences are only stored here; no emails are sent yet.
    """

    permission_classes = [IsAuthenticated]

    FIELD_NAMES = (
        "email_daily_report",
        "email_trimester_report",
        "email_report_card",
    )

    def _payload(self, user):
        return {name: bool(getattr(user, name)) for name in self.FIELD_NAMES}

    def get(self, request):
        return Response(self._payload(request.user), status=status.HTTP_200_OK)

    def _update(self, request):
        updates = {}
        for name in self.FIELD_NAMES:
            if name in request.data:
                updates[name] = bool(request.data[name])

        if not updates:
            return Response(
                {"error": "No notification settings provided."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        for name, value in updates.items():
            setattr(request.user, name, value)
        request.user.save(update_fields=list(updates.keys()))

        return Response(self._payload(request.user), status=status.HTTP_200_OK)

    def put(self, request, *args, **kwargs):
        return self._update(request)

    def patch(self, request, *args, **kwargs):
        return self._update(request)


class ParentAssignmentsView(APIView):
    """GET /parent/assignments/?student_id=<id>[&class_id=<id>] — assignments
    for one of the logged-in parent's children."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        student_id = request.query_params.get("student_id")
        if not student_id:
            return Response(
                {"error": "student_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            student_id = int(student_id)
        except (TypeError, ValueError):
            return Response(
                {"error": "student_id must be an integer."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not _is_parent_of(request.user, student_id):
            return Response(
                {"error": "You are not linked to this student."},
                status=status.HTTP_403_FORBIDDEN,
            )

        assignments = (
            Assignment.objects.filter(
                student_id=student_id,
                classroom__is_assignment_based=True,
            )
            .prefetch_related("quran_ranges")
            .order_by("-date_due", "-assignment_id")
        )

        class_id = request.query_params.get("class_id")
        if class_id:
            try:
                class_id = int(class_id)
            except (TypeError, ValueError):
                return Response(
                    {"error": "class_id must be an integer."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            assignments = assignments.filter(classroom_id=class_id)

        return Response(
            [_serialize_assignment(a) for a in assignments],
            status=status.HTTP_200_OK,
        )


def _memorization_timeline(assignment, today=None):
    """Day-by-day plan of remaining ayahs for a QuranRange assignment.

    Ranges that haven't passed yet contribute their full ayah count to the
    remaining total, which is spread evenly across the days from today
    through the due date (inclusive). Overdue assignments get a single day.

    Returns a dict with the remaining totals and a `timeline` list of
    {date, ayah_count} entries.
    """
    today = today or timezone.localdate()

    ranges = list(assignment.quran_ranges.all())
    remaining_ranges = [r for r in ranges if r.passed is not True]
    remaining_ayahs = sum(
        max(r.ayah_final - r.ayah_init + 1, 0) for r in remaining_ranges
    )

    days_left = (assignment.date_due - today).days
    overdue = days_left < 0
    # Days from today through the due date, inclusive; never fewer than one.
    num_days = 1 if overdue else max(days_left + 1, 1)

    base, extra = divmod(remaining_ayahs, num_days)
    timeline = []
    for offset in range(num_days):
        ayah_count = base + (1 if offset < extra else 0)
        timeline.append(
            {
                "date": (today + datetime.timedelta(days=offset)).isoformat(),
                "ayah_count": ayah_count,
            }
        )

    return {
        "assignment_id": assignment.assignment_id,
        "date_assigned": assignment.date_assigned.isoformat(),
        "date_due": assignment.date_due.isoformat(),
        "completed": assignment.completed,
        "overdue": overdue,
        "days_remaining": max(days_left, 0),
        "total_remaining_ayahs": remaining_ayahs,
        "timeline": timeline,
    }


class ParentMemorizationTimelineView(APIView):
    """GET /parent/memorization_timeline/?assignment_id=<id> — for an
    incomplete QuranRange assignment, how many ayahs to memorize each day
    from today through the due date."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        assignment_id = request.query_params.get("assignment_id")
        if not assignment_id:
            return Response(
                {"error": "assignment_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            assignment_id = int(assignment_id)
        except (TypeError, ValueError):
            return Response(
                {"error": "assignment_id must be an integer."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        assignment = get_object_or_404(
            Assignment,
            assignment_id=assignment_id,
            assignment_type="QuranRange",
            classroom__is_assignment_based=True,
        )

        if not _is_parent_of(request.user, assignment.student_id):
            return Response(
                {"error": "You are not linked to this student."},
                status=status.HTTP_403_FORBIDDEN,
            )

        return Response(
            _memorization_timeline(assignment), status=status.HTTP_200_OK
        )


quran_surahs = {
    1: "Al-Fatiha",
    2: "Al-Baqara",
    3: "Aal-E-Imran",
    4: "An-Nisa",
    5: "Al-Ma'ida",
    6: "Al-An'am",
    7: "Al-A'raf",
    8: "Al-Anfal",
    9: "At-Tawbah",
    10: "Yunus",
    11: "Hud",
    12: "Yusuf",
    13: "Ar-Ra'd",
    14: "Ibrahim",
    15: "Al-Hijr",
    16: "An-Nahl",
    17: "Al-Isra",
    18: "Al-Kahf",
    19: "Maryam",
    20: "Ta-Ha",
    21: "Al-Anbiya",
    22: "Al-Hajj",
    23: "Al-Mu'minun",
    24: "An-Nur",
    25: "Al-Furqan",
    26: "Ash-Shu'ara",
    27: "An-Naml",
    28: "Al-Qasas",
    29: "Al-Ankabut",
    30: "Ar-Rum",
    31: "Luqman",
    32: "As-Sajdah",
    33: "Al-Ahzab",
    34: "Saba",
    35: "Fatir",
    36: "Ya-Sin",
    37: "As-Saffat",
    38: "Sad",
    39: "Az-Zumar",
    40: "Ghafir",
    41: "Fussilat",
    42: "Ash-Shura",
    43: "Az-Zukhruf",
    44: "Ad-Dukhan",
    45: "Al-Jathiyah",
    46: "Al-Ahqaf",
    47: "Muhammad",
    48: "Al-Fath",
    49: "Al-Hujurat",
    50: "Qaf",
    51: "Adh-Dhariyat",
    52: "At-Tur",
    53: "An-Najm",
    54: "Al-Qamar",
    55: "Ar-Rahman",
    56: "Al-Waqi'ah",
    57: "Al-Hadid",
    58: "Al-Mujadila",
    59: "Al-Hashr",
    60: "Al-Mumtahanah",
    61: "As-Saff",
    62: "Al-Jumu'ah",
    63: "Al-Munafiqun",
    64: "At-Taghabun",
    65: "At-Talaq",
    66: "At-Tahrim",
    67: "Al-Mulk",
    68: "Al-Qalam",
    69: "Al-Haqqah",
    70: "Al-Ma'arij",
    71: "Nuh",
    72: "Al-Jinn",
    73: "Al-Muzzammil",
    74: "Al-Muddaththir",
    75: "Al-Qiyamah",
    76: "Al-Insan",
    77: "Al-Mursalat",
    78: "An-Naba",
    79: "An-Nazi'at",
    80: "Abasa",
    81: "At-Takwir",
    82: "Al-Infitar",
    83: "Al-Mutaffifin",
    84: "Al-Inshiqaq",
    85: "Al-Buruj",
    86: "At-Tariq",
    87: "Al-A'la",
    88: "Al-Ghashiyah",
    89: "Al-Fajr",
    90: "Al-Balad",
    91: "Ash-Shams",
    92: "Al-Lail",
    93: "Ad-Duha",
    94: "Ash-Sharh",
    95: "At-Tin",
    96: "Al-'Alaq",
    97: "Al-Qadr",
    98: "Al-Bayyinah",
    99: "Az-Zalzalah",
    100: "Al-'Adiyat",
    101: "Al-Qari'ah",
    102: "At-Takathur",
    103: "Al-'Asr",
    104: "Al-Humazah",
    105: "Al-Fil",
    106: "Quraish",
    107: "Al-Ma'un",
    108: "Al-Kawthar",
    109: "Al-Kafirun",
    110: "An-Nasr",
    111: "Al-Masad",
    112: "Al-Ikhlas",
    113: "Al-Falaq",
    114: "An-Nas"
}

