import datetime
from rest_framework import serializers
from django.contrib.auth import get_user_model
from .models import *
from .attendance import normalize_attendance, synchronize_attendance, unified_attendance_records
from django.utils import timezone
from datetime import timedelta
from django.db import transaction
from api.resolvePages import resolvePages
from django.shortcuts import get_object_or_404

User = get_user_model()

class RegisterSerializer(serializers.Serializer):
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    username = serializers.CharField()
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)
    role = serializers.CharField()
 
    def create(self, validated_data):
        role_name = validated_data.pop("role")
        if role_name == "Teacher":
            role_obj = 0
        elif role_name == "Parent":
            role_obj = 1
        elif role_name == "Student":
            role_obj = 2
 
        user = User.objects.create_user(
            username=validated_data["username"],
            email=validated_data["email"],
            password=validated_data["password"],
            first_name=validated_data["first_name"],
            last_name=validated_data["last_name"],
            role=role_obj,
        )
 
        return user

class AdminUserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "first_name", "last_name", "username", "email", "role"]
 
    
class ClassModeSerializer(serializers.Serializer):
    """Validate class tracking flags, defaulting legacy requests to assignments."""

    is_assignment_based = serializers.BooleanField(required=False)
    is_log_based = serializers.BooleanField(required=False)

    def validate(self, data):
        assignment_based = data.get("is_assignment_based", True)
        log_based = data.get("is_log_based", False)
        if not assignment_based and not log_based:
            raise serializers.ValidationError(
                {"is_log_based": "At least one class tracking mode must be selected."}
            )
        data["is_assignment_based"] = assignment_based
        data["is_log_based"] = log_based
        return data


class CreateClassSerializer(serializers.Serializer):
    class_name = serializers.CharField()
    is_assignment_based = serializers.BooleanField(required=False, default=True)
    is_log_based = serializers.BooleanField(required=False, default=False)

    def validate(self, data):
        if not data["is_assignment_based"] and not data["is_log_based"]:
            raise serializers.ValidationError(
                {"is_log_based": "At least one class tracking mode must be selected."}
            )
        return data

    def create(self, validated_data):
        user = self.context["request"].user
        classroom = Class.objects.create(
            teachers=[user.id],
            class_name=validated_data["class_name"],
            is_assignment_based=validated_data["is_assignment_based"],
            is_log_based=validated_data["is_log_based"],
        )
        return classroom


class ClassSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="class_id", read_only=True)
    title = serializers.CharField(source="class_name", read_only=True)

    status = serializers.SerializerMethodField()
    students = serializers.SerializerMethodField()
    student_ids = serializers.SerializerMethodField()
    class_type = serializers.ReadOnlyField()

    class Meta:
        model = Class
        fields = [
            "id",
            "title",
            "program",
            "teachers",
            "students",
            "student_ids",
            "schedule",
            "room",
            "status",
            "is_assignment_based",
            "is_log_based",
            "class_type",
        ]

    def get_students(self, obj):
        return len(obj.students or [])

    def get_student_ids(self, obj):
        return obj.students or []

    def get_status(self, obj):
        return "active" if obj.status else "inactive"


class UpdateClassSerializer(serializers.ModelSerializer):
    class Meta:
        model = Class
        fields = [
            "class_name",
            "program",
            "schedule",
            "room",
            "status",
            "teachers",
            "students",
            "is_assignment_based",
            "is_log_based",
        ]

    def validate(self, data):
        assignment_based = data.get(
            "is_assignment_based", self.instance.is_assignment_based
        )
        log_based = data.get("is_log_based", self.instance.is_log_based)
        if not assignment_based and not log_based:
            raise serializers.ValidationError(
                {"is_log_based": "At least one class tracking mode must be selected."}
            )
        return data

    def update(self, instance, validated_data):
        teachers = validated_data.pop("teachers", None)
        students = validated_data.pop("students", None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        if teachers is not None:
            # If Class.teachers is a JSONField:
            instance.teachers = teachers
            # If Class.teachers is a ManyToManyField instead, use:
            # instance.teachers.set(teachers)

        if students is not None:
            # If Class.students is a JSONField:
            instance.students = students
            # If Class.students is a ManyToManyField instead, use:
            # instance.students.set(students)

        instance.save()
        return instance

class AnnouncementSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="announcement_id", read_only=True)
    date = serializers.SerializerMethodField()

    class Meta:
        model = Announcement
        fields = ["id", "title", "detail", "date"]

    def get_date(self, obj):
        today = timezone.now().date()
        delta = (obj.date - today).days

        if delta == 0:
            return "Today"
        elif delta == 1:
            return "Tomorrow"
        elif 1 < delta <= 7:
            return obj.date.strftime("%A")  # e.g. "Saturday"
        else:
            return obj.date.strftime("%b %d, %Y")  # fallback: "Jun 14, 2026"


# ── Attendance ────────────────────────────────────────────────────────────────

class LogAttendanceSerializer(serializers.Serializer):
    student_id   = serializers.IntegerField()
    classroom_id = serializers.IntegerField()
    # Matches exactly what the frontend sends: 'Present', 'Absent', 'Excused Absence'
    attendance   = serializers.ChoiceField(choices=['Present', 'Absent', 'Excused Absence'])
    date         = serializers.DateField(default=datetime.date.today)

    def to_representation(self, instance):
        return {
            "attendance_log_id": instance.attendance_log_id,
            "student_id": instance.student_id,
            "classroom_id": instance.classroom_id,
            "attendance": instance.status,
            "date": instance.date,
        }

    def create(self, validated_data):
        student = get_object_or_404(User, id=validated_data["student_id"])
        classroom = get_object_or_404(Class, class_id=validated_data["classroom_id"])
        if not classroom.is_assignment_based:
            raise serializers.ValidationError(
                {"classroom_id": "Assignment attendance is not enabled for this class."}
            )
        # Attendance is shared by assignment and hybrid classes.  The helper
        # also maintains a partial Log so Quick Attendance and the log screen
        # always see the same value.
        return synchronize_attendance(
            student=student,
            classroom=classroom,
            date=validated_data["date"],
            attendance=validated_data["attendance"],
            create_partial_log=True,
        )


class QuranRangeSerializer(serializers.Serializer):
    input_type = serializers.ChoiceField(choices=["ayah", "page"])
    passed = serializers.BooleanField(required=False, allow_null=True)
    log_type = serializers.IntegerField(required=False, allow_null=True)  # 0 - Reading, 1 - Memorization, 2 - Review

    # Ayah input — required only when input_type == "ayah" (enforced in validate())
    surah = serializers.IntegerField(required=False)
    ayah_init = serializers.IntegerField(required=False)
    ayah_final = serializers.IntegerField(required=False)

    # Page input — required only when input_type == "page" (enforced in validate())
    page_init = serializers.IntegerField(required=False)
    page_final = serializers.IntegerField(required=False)

    def validate(self, data):
        input_type = data.get("input_type")

        if input_type == "ayah":
            missing = [f for f in ("surah", "ayah_init", "ayah_final") if data.get(f) is None]
            if missing:
                raise serializers.ValidationError(
                    {field: "This field is required for ayah input." for field in missing}
                )

        elif input_type == "page":
            errors = {}
            page_init = data.get("page_init")
            page_final = data.get("page_final")

            if page_init is None:
                errors["page_init"] = "This field is required for page input."
            elif not (1 <= page_init <= 604):
                errors["page_init"] = "Must be an integer between 1 and 604."

            if page_final is None:
                errors["page_final"] = "This field is required for page input."
            elif not (1 <= page_final <= 604):
                errors["page_final"] = "Must be an integer between 1 and 604."

            if page_init is not None and page_final is not None and page_final < page_init:
                errors["page_final"] = "Must be greater than or equal to page_init."

            if errors:
                raise serializers.ValidationError(errors)

        return data

def _create_ranges_for_assignment(assignment, ranges_data):
    for range_data in ranges_data:
        passed = range_data.get("passed", None)
        log_type = range_data.get("log_type", None)

        if range_data["input_type"] == "ayah":
            QuranRange.objects.create(
                assignment=assignment,
                passed=passed,
                log_type=log_type,
                surah=range_data["surah"],
                ayah_init=range_data["ayah_init"],
                ayah_final=range_data["ayah_final"],
            )
        else:
            resolved_ranges = resolvePages.pagesToSurah(
                range_data["page_init"],
                range_data["page_final"],
            )
            for resolved in resolved_ranges:
                QuranRange.objects.create(
                    assignment=assignment,
                    passed=passed,
                    log_type=log_type,
                    surah=resolved["surah"],
                    ayah_init=resolved["ayah_init"],
                    ayah_final=resolved["ayah_final"],
                )


class CreateAssignmentSerializer(serializers.Serializer):
    student_id = serializers.IntegerField()
    class_id = serializers.IntegerField()
    # Identifies the kind of assignment (e.g. "QuranRange" means QuranRange
    # rows may be attached). Defaults to "QuranRange" since that is the only
    # detail type that exists so far.
    assignment_type = serializers.CharField(default="QuranRange")
    date_assigned = serializers.DateField(default=timezone.localdate)
    date_due = serializers.DateField(required=False)
    completed = serializers.BooleanField(default=False)
    score = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=100)
    weight = serializers.IntegerField(required=False, min_value=0, default=1)
    ranges = QuranRangeSerializer(many=True, required=False, default=list)

    def validate(self, data):
        if data.get("ranges") and data.get("assignment_type", "QuranRange") != "QuranRange":
            raise serializers.ValidationError(
                {"ranges": "Ranges can only be attached to a 'QuranRange' assignment."}
            )

        date_assigned = data.get("date_assigned")
        date_due = data.get("date_due")
        if date_due is not None and date_assigned is not None and date_due < date_assigned:
            raise serializers.ValidationError(
                {"date_due": "Due date must be on or after the assigned date."}
            )

        return data

    def create(self, validated_data):
        ranges_data = validated_data.pop("ranges", [])
        student = get_object_or_404(User, id=validated_data["student_id"])
        classroom = get_object_or_404(Class, class_id=validated_data["class_id"])
        if not classroom.is_assignment_based:
            raise serializers.ValidationError(
                {"class_id": "Assignments are not enabled for this class."}
            )
        date_assigned = validated_data["date_assigned"]

        with transaction.atomic():
            assignment = Assignment.objects.create(
                student=student,
                classroom=classroom,
                assignment_type=validated_data.get("assignment_type", "QuranRange"),
                date_assigned=date_assigned,
                date_due=validated_data.get("date_due", date_assigned),
                completed=validated_data.get("completed", False),
                score=validated_data.get("score"),
                weight=validated_data.get("weight", 1),
            )
            if ranges_data:
                _create_ranges_for_assignment(assignment, ranges_data)

        return assignment


def _create_ranges_for_log(log, ranges_data):
    for range_data in ranges_data:
        passed = range_data.get("passed", None)
        log_type = range_data.get("log_type", None)

        if range_data["input_type"] == "ayah":
            QuranRange.objects.create(
                log=log,
                passed=passed,
                log_type=log_type,
                surah=range_data["surah"],
                ayah_init=range_data["ayah_init"],
                ayah_final=range_data["ayah_final"],
            )
        else:
            resolved_ranges = resolvePages.pagesToSurah(
                range_data["page_init"],
                range_data["page_final"],
            )
            for resolved in resolved_ranges:
                QuranRange.objects.create(
                    log=log,
                    passed=passed,
                    log_type=log_type,
                    surah=resolved["surah"],
                    ayah_init=resolved["ayah_init"],
                    ayah_final=resolved["ayah_final"],
                )


class CreateLogSerializer(serializers.Serializer):
    student_id = serializers.IntegerField()
    class_id = serializers.IntegerField()
    behavior = serializers.IntegerField(
        min_value=1, max_value=5, required=False, allow_null=True
    )
    attendance = serializers.IntegerField(min_value=0, max_value=2, required=False)
    comments = serializers.CharField(required=False, allow_blank=True, default="")
    date = serializers.DateField(default=timezone.localdate)
    ranges = QuranRangeSerializer(many=True, required=False, default=list)

    def create(self, validated_data):
        ranges_data = validated_data.pop("ranges", [])
        student = get_object_or_404(User, id=validated_data["student_id"])
        classroom = get_object_or_404(Class, class_id=validated_data["class_id"])
        if not classroom.is_log_based:
            raise serializers.ValidationError(
                {"class_id": "Logs are not enabled for this class."}
            )
        log_date = validated_data["date"]
        attendance_code = validated_data.get("attendance")
        if attendance_code is None:
            # Completing a partial quick-attendance log without resending the
            # attendance step must not reset it to Present.
            existing = unified_attendance_records(
                student_id=student.id,
                classroom_id=classroom.class_id,
                date=log_date,
            )
            attendance_code = existing[0]["attendance_code"] if existing else 0

        with transaction.atomic():
            # Keep the historical behavior: one log per student/class/day.
            Log.objects.filter(
                student=student,
                logged_by=classroom,
                date=log_date,
            ).delete()

            log = Log.objects.create(
                student=student,
                logged_by=classroom,
                comments=validated_data.get("comments", ""),
                date=log_date,
                behavior=validated_data.get("behavior", 5),
                attendance=attendance_code,
            )
            _create_ranges_for_log(log, ranges_data)
            synchronize_attendance(
                student=student,
                classroom=classroom,
                date=log_date,
                attendance=attendance_code,
            )

        return log


# ── Student ──────────────────────────────────────────────────────────────────
class StudentSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "first_name", "last_name"]

## Report Card ##
SCORE_FIELDS = (
    "behavior_score",
    "reading_score",
    "review_score",
    "memorization_score",
    "attendance_score",
)

class CreateReportCardSerializer(serializers.ModelSerializer):
    class Meta:
        model = Report_Card
        fields = [
            "student",
            "classroom",
            "behavior_score",
            "reading_score",
            "review_score",
            "memorization_score",
            "attendance_score",
            "trimester",
            "date",
            "comments",
            "start_date",
            "end_date",
        ]

    def validate(self, data):
        errors = {}

        for field in SCORE_FIELDS:
            value = data.get(field)
            if value is not None and not (1 <= value <= 5):
                errors[field] = "Must be between 1 and 5."

        trimester = data.get("trimester")
        if trimester is not None and not (1 <= trimester <= 3):
            errors["trimester"] = "Must be between 1 and 3."

        start_date, end_date = data.get("start_date"), data.get("end_date")
        if start_date and end_date and start_date > end_date:
            errors["end_date"] = "End date must be on or after the start date."

        if errors:
            raise serializers.ValidationError(errors)
        return data


class ReportCardSerializer(serializers.ModelSerializer):
    class Meta:
        model = Report_Card
        fields = [
            "id",
            "student",
            "classroom",
            "behavior_score",
            "reading_score",
            "review_score",
            "memorization_score",
            "attendance_score",
            "trimester",
            "date",
            "comments",
            "start_date",
            "end_date",
        ]

class TeacherListSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "first_name", "last_name", "email"]