import datetime
from rest_framework import serializers
from django.contrib.auth import get_user_model
from .models import *
from django.utils import timezone
from datetime import timedelta
from django.db import transaction
from api.resolvePages import resolvePages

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
 
    
class CreateClassSerializer(serializers.Serializer):
    class_name = serializers.CharField()

    def create(self, validated_data):
        user = self.context["request"].user
        
        classroom = Class.objects.create(teacher =  [user],class_name = validated_data["class_name"])

        return classroom

class ClassSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="class_id", read_only=True)
    title = serializers.CharField(source="class_name", read_only=True)

    status = serializers.SerializerMethodField()
    students = serializers.SerializerMethodField()


    class Meta:
        model = Class
        fields = [
            "id",
            "title",
            "program",
            "teachers",
            "students",
            "schedule",
            "room",
            "status",
        ]

    def get_students(self, obj):
        return len(obj.students or [])

    def get_status(self, obj):
        return "active" if obj.status else "inactive"

class UpdateClassSerializer(serializers.ModelSerializer):
    class Meta:
        model = Class
        fields = ["class_name", "program", "schedule", "room", "status"]

        extra_kwargs = {
            "class_name": {"required": False, "allow_blank": True},
            "program": {"required": False, "allow_blank": True},
            "schedule": {"required": False, "allow_blank": True},
            "room": {"required": False, "allow_blank": True},
            "status": {"required": False},
        }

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
        # The saved Attendance_Log model has different field names (`present`
        # instead of `attendance`), so build the response from its actual fields.
        return {
            "attendance_log_id": instance.attendance_log_id,
            "student_id": instance.student_id,
            "classroom_id": instance.classroom_id,
            "present": instance.present,
            "date": instance.date,
        }

    def create(self, validated_data):
        teacher = self.context["request"].user
        student = User.objects.get(id=validated_data["student_id"])
        classroom = Class.objects.get(class_id=validated_data["classroom_id"])
        present = validated_data["attendance"] == "Present"
        log_date = validated_data["date"]

        attendance_log = Attendance_Log.objects.create(
            student=student,
            classroom=classroom,
            present=present,
            date=log_date,
        )

        # If the student was present yesterday but no behavior log was recorded,
        # auto-create one with a perfect score — assume good behavior if teacher
        # didn't flag anything.
        yesterday = log_date - datetime.timedelta(days=1)
        was_present_yesterday = Attendance_Log.objects.filter(
            student=student, date=yesterday, present=True
        ).exists()
        if was_present_yesterday:
            behavior_logged = Behavior_Log.objects.filter(
                student=student, date=yesterday
            ).exists()
            if not behavior_logged:
                Behavior_Log.objects.create(
                    student=student,
                    logged_by=teacher,
                    score=5,
                    comments="",
                    date=yesterday,
                )

        return attendance_log


class AttendanceLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = Attendance_Log
        fields = "__all__"


# ── Behavior ──────────────────────────────────────────────────────────────────

class LogBehaviorSerializer(serializers.Serializer):
    student_id = serializers.IntegerField()
    score      = serializers.IntegerField(min_value=1, max_value=5)
    comments   = serializers.CharField(required=False, allow_blank=True, default="")
    date       = serializers.DateField(default=datetime.date.today)

    def create(self, validated_data):
        teacher = self.context["request"].user
        student = User.objects.get(id=validated_data["student_id"])

        behavior_log = Behavior_Log.objects.create(
            student=student,
            logged_by=teacher,
            score=validated_data["score"],
            comments=validated_data.get("comments", ""),
            date=validated_data["date"],
        )
        return behavior_log


class BehaviorLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = Behavior_Log
        fields = "__all__"

class QuranRangeSerializer(serializers.Serializer):
    input_type = serializers.ChoiceField(choices=["ayah", "page"])
    passed = serializers.BooleanField(required=False)
    log_type = serializers.IntegerField(required=False)  # 0 - Reading, 1 - Memorization, 2 - Review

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


class CreateLogSerializer(serializers.Serializer):

    student_id = serializers.IntegerField()
    class_id = serializers.IntegerField()
    behavior = serializers.IntegerField(min_value=1, max_value=5, default=5)
    attendance = serializers.IntegerField(min_value=0, max_value=2, default=0)  # 0 - Present   1-Absent    2- Excused Absence
    comments = serializers.CharField(required=False, allow_blank=True, default="")
    date = serializers.DateField(default=datetime.date.today)
    ranges = QuranRangeSerializer(many=True)

    def create(self, validated_data):
        ranges_data = validated_data.pop("ranges")

        student = User.objects.get(id=validated_data["student_id"])
        classroom = Class.objects.get(class_id=validated_data["class_id"])

        # Atomic so a resolve_pages() failure (or any range-creation failure)
        # rolls back the Log too — never leaves a Log with only some of its
        # ranges saved.
        with transaction.atomic():
            log = Log.objects.create(
                student=student,
                logged_by=classroom,
                comments=validated_data.get("comments", ""),
                date=validated_data["date"],
                behavior=validated_data.get("behavior", None),
                attendance=validated_data.get("attendance", 0),
            )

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
                else:  # "page"
                    # Serializer-level validation already guarantees 1-604
                    # and page_final >= page_init, so resolve_pages() here
                    # is only ever called with an in-range, valid input.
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