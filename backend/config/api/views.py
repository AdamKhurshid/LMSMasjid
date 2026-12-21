from django.shortcuts import render
from rest_framework.response import Response
from rest_framework.decorators import api_view
from django.contrib.auth import get_user_model
from .serializers import *
from .models import *
from rest_framework import generics
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.generics import ListAPIView
from rest_framework import status
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from django.http import HttpResponse
from django.utils.dateparse import parse_date
from .reportDocx import DOCX_CONTENT_TYPE, build_trimester_report, build_custom_range_report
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


class CreateLogView(generics.CreateAPIView):
    serializer_class = CreateLogSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        log = serializer.save()
        return Response({"id": log.log_id}, status=status.HTTP_201_CREATED)

class ClassLogsView(generics.ListAPIView):
    serializer_class = CreateLogSerializer

    def get_queryset(self):
        class_id = self.kwargs["class_id"]
        date_str = self.request.query_params.get("date")
        target_date = (
            datetime.date.fromisoformat(date_str)
            if date_str
            else timezone.localdate()
        )
        return (
            Log.objects.filter(logged_by_id=class_id, date=target_date)
            .prefetch_related("ranges")
            .order_by("student_id", "-log_id")
        )

    def list(self, request, *args, **kwargs):
        queryset = self.get_queryset()
        payload = [
            {
                "log_id": log.log_id,
                "student_id": log.student_id,
                "class_id": log.logged_by_id,
                "date": log.date.isoformat(),
                "attendance": log.attendance,
                "behavior": log.behavior,
                "comments": log.comments or "",
                "ranges": QuranRangeSerializer(log.ranges.all(), many=True).data,
            }
            for log in queryset
        ]
        return Response(payload, status=status.HTTP_200_OK)

class UpdateLogView(generics.GenericAPIView):
    serializer_class = CreateLogSerializer

    def get_object(self):
        return get_object_or_404(Log, log_id=self.request.data.get("log_id"))

    def post(self, request, *args, **kwargs):
        instance = self.get_object()

        if "attendance" in request.data and request.data["attendance"] is not None:
            instance.attendance = int(request.data["attendance"])

        if "behavior" in request.data:
            instance.behavior = request.data.get("behavior")

        if "comments" in request.data:
            instance.comments = request.data.get("comments") or ""

        ranges_data = request.data.get("ranges")
        if ranges_data is not None:
            range_serializer = QuranRangeSerializer(data=ranges_data, many=True)
            range_serializer.is_valid(raise_exception=True)

            with transaction.atomic():
                instance.save()
                # Replace draft ranges only when ranges are explicitly sent
                QuranRange.objects.filter(log=instance).delete()
                for range_data in range_serializer.validated_data:
                    passed = range_data.get("passed", None)
                    log_type = range_data.get("log_type", None)
                    if range_data["input_type"] == "ayah":
                        QuranRange.objects.create(
                            log=instance,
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
                                log=instance,
                                passed=passed,
                                log_type=log_type,
                                surah=resolved["surah"],
                                ayah_init=resolved["ayah_init"],
                                ayah_final=resolved["ayah_final"],
                            )
        else:
            instance.save()

        return Response({"id": instance.log_id}, status=status.HTTP_200_OK)


class DeleteLogView(generics.GenericAPIView):
    serializer_class = CreateLogSerializer

    def get_object(self):
        return get_object_or_404(
            Log,
            log_id = self.request.data.get('log_id')
        )

    def post(self, request, *args, **kwargs):
        instance = self.get_object()
        
        instance.delete()

        return Response({"id": instance.log_id}, status=status.HTTP_200_OK)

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
        "surah": range_obj.surah,
        "ayah_init": range_obj.ayah_init,
        "ayah_final": range_obj.ayah_final,
        "passed": range_obj.passed,
        "log_type": LOG_TYPE_MAP.get(range_obj.log_type, "unknown"),
    }


class GetLogsView(generics.GenericAPIView):
    def get(self, request, *args, **kwargs):
        class_id = request.query_params.get("class_id")
        if not class_id:
            return Response({"error": "class_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        date_str = request.query_params.get("date")
        logs_qs = Log.objects.filter(logged_by_id=class_id).select_related("student")
        if date_str:
            logs_qs = logs_qs.filter(date=datetime.date.fromisoformat(date_str))

        logs = list(logs_qs)
        ranges = QuranRange.objects.filter(log__in=logs).select_related("log")

        sorted_ranges = {log.log_id: [] for log in logs}
        for r in ranges:
            sorted_ranges[r.log_id].append(_serialize_range(r))

        result = {}
        for log in logs:
            student_id = log.student_id
            result.setdefault(student_id, [])
            if log.attendance == 0:
                result[student_id].append({
                    "id": log.log_id,
                    "log_id": log.log_id,
                    "date": log.date.isoformat(),
                    "attendance": 0,
                    "behavior": log.behavior,
                    "comments": log.comments or "",
                    "ranges": sorted_ranges.get(log.log_id, []),
                })
            else:
                result[student_id].append({
                    "id": log.log_id,
                    "log_id": log.log_id,
                    "date": log.date.isoformat(),
                    "attendance": log.attendance,
                })

        return Response(result, status=status.HTTP_200_OK)


class ClassLogsView(generics.GenericAPIView):
    """Returns a flat list of logs for a class on ?date=YYYY-MM-DD (defaults to today)."""

    def get(self, request, class_id, *args, **kwargs):
        date_str = request.query_params.get("date")
        target_date = (
            datetime.date.fromisoformat(date_str)
            if date_str
            else timezone.localdate()
        )

        logs = list(
            Log.objects.filter(logged_by_id=class_id, date=target_date)
            .prefetch_related("ranges")
            .order_by("student_id", "-log_id")
        )

        payload = [
            {
                "id": log.log_id,
                "log_id": log.log_id,
                "student_id": log.student_id,
                "class_id": log.logged_by_id,
                "date": log.date.isoformat(),
                "attendance": log.attendance,
                "behavior": log.behavior,
                "comments": log.comments or "",
                "ranges": [_serialize_range(r) for r in log.ranges.all()],
            }
            for log in logs
        ]
        return Response(payload, status=status.HTTP_200_OK)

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

        raw_teacher_ids = _normalize_id_list(request.data.get("teacher_ids", []))
        raw_existing_student_ids = _normalize_id_list(
            request.data.get("existing_student_ids", [])
        )
        first_names = request.data.get("first_names") or []
        last_names = request.data.get("last_names") or []

        if len(first_names) != len(last_names):
            return Response(
                {"error": "first_names and last_names must have the same length."},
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

        created_students = []

        with transaction.atomic():
            for raw_first, raw_last in zip(first_names, last_names):
                first = (raw_first or "").strip()
                last = (raw_last or "").strip()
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
                    password="studentpass",
                    role=2,
                )
                if student.id not in student_ids:
                    student_ids.append(student.id)
                created_students.append({"student_id": student.id, "username": username})

            classroom = Class.objects.create(
                class_name=class_name,
                program=program,
                schedule=schedule,
                room=room,
                teachers=ordered_teacher_ids,
                students=student_ids,
                status=True,
            )

        return Response(
            {
                "class_id": classroom.class_id,
                "teachers": classroom.teachers,
                "students": classroom.students,
                "created": created_students,
            },
            status=http_status.HTTP_201_CREATED,
        )
def range_to_pages(range_obj):
    """Estimates Mushaf pages for a QuranRange down to fractional page precision."""
    surah_idx = range_obj.surah - 1
    if not (0 <= surah_idx < len(SURAH_AYAH_COUNTS)):
        return 0.0
    ayah_span = max(0, range_obj.ayah_final - range_obj.ayah_init + 1)
    # Proportional fallback across the 604-page Mushaf; replace with a
    # Mushaf page-boundary table if exact page-turn accuracy is required.
    return (ayah_span / TOTAL_QURAN_AYAHS) * TOTAL_MUSHAF_PAGES


def compute_student_stats(student_id, class_id):
    logs = list(
        Log.objects.filter(student_id=student_id, logged_by_id=class_id)
        .prefetch_related("ranges")
    )
    total_logs = len(logs)
    if total_logs == 0:
        return {
            "student_id": student_id,
            "class_id": class_id,
            "log_count": 0,
            "unexcused_absence_pct": 0.0,
            "memorized_pages": 0.0,
            "reviewed_pages": 0.0,
            "avg_behavior": None,
        }

    unexcused_absences = sum(1 for log in logs if log.attendance == 1)
    unexcused_absence_pct = round((unexcused_absences / total_logs) * 100, 1)

    memorized_pages = 0.0
    reviewed_pages = 0.0
    behaviors = []

    for log in logs:
        if log.behavior is not None:
            behaviors.append(log.behavior)
        for r in log.ranges.all():
            pages = range_to_pages(r)
            if r.log_type == 1:
                memorized_pages += pages
            elif r.log_type == 2:
                reviewed_pages += pages

    avg_behavior = round(sum(behaviors) / len(behaviors), 1) if behaviors else None

    return {
        "student_id": student_id,
        "class_id": class_id,
        "log_count": total_logs,
        "unexcused_absence_pct": unexcused_absence_pct,
        "memorized_pages": round(memorized_pages, 1),
        "reviewed_pages": round(reviewed_pages, 1),
        "avg_behavior": avg_behavior,
    }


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

        # Include any student who has logs in this class even if omitted from JSON list.
        logged_ids = list(
            Log.objects.filter(logged_by=classroom)
            .values_list("student_id", flat=True)
            .distinct()
        )
        all_student_ids = list(dict.fromkeys([*student_ids, *logged_ids]))

        per_student = [compute_student_stats(sid, class_id) for sid in all_student_ids]
        active = [s for s in per_student if s["log_count"] > 0]

        if not active:
            return Response(
                {
                    "class_id": class_id,
                    "student_count": len(all_student_ids),
                    "active_student_count": 0,
                    "avg_unexcused_absence_pct": 0.0,
                    "avg_memorized_pages": 0.0,
                    "avg_reviewed_pages": 0.0,
                    "avg_behavior": None,
                },
                status=status.HTTP_200_OK,
            )

        behavior_scores = [s["avg_behavior"] for s in active if s["avg_behavior"] is not None]

        return Response(
            {
                "class_id": class_id,
                "student_count": len(all_student_ids),
                "active_student_count": len(active),
                "avg_unexcused_absence_pct": round(
                    sum(s["unexcused_absence_pct"] for s in active) / len(active), 1
                ),
                "avg_memorized_pages": round(
                    sum(s["memorized_pages"] for s in active) / len(active), 1
                ),
                "avg_reviewed_pages": round(
                    sum(s["reviewed_pages"] for s in active) / len(active), 1
                ),
                "avg_behavior": round(sum(behavior_scores) / len(behavior_scores), 1)
                if behavior_scores
                else None,
            },
            status=status.HTTP_200_OK,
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

SURAH_AYAH_COUNTS = [
    7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128,
    111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73,
    54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60,
    49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52,
    44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19,
    26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3,
    6, 3, 5, 4, 5, 6,
]
TOTAL_MUSHAF_PAGES = 604.0
TOTAL_QURAN_AYAHS = float(sum(SURAH_AYAH_COUNTS))


