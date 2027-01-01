"""Shared attendance synchronization and latest-value reads.

Attendance is stored in ``Attendance_Log`` while ``Log.attendance`` remains as a
compatibility field for the original log screens.  Every API write updates both
representations.  Reads reconcile the two by their update timestamps so an older
attendance write cannot overwrite a newer log (or vice versa).
"""

import datetime

from django.db import transaction
from django.utils import timezone

from .models import Attendance_Log, Log


STATUS_TO_CODE = {
    "Present": 0,
    "Absent": 1,
    "Excused Absence": 2,
}
CODE_TO_STATUS = {code: status for status, code in STATUS_TO_CODE.items()}


def normalize_attendance(value):
    """Return the legacy numeric code for a label or numeric attendance value."""
    if isinstance(value, str):
        value = value.strip()
        if value in STATUS_TO_CODE:
            return STATUS_TO_CODE[value]
        try:
            value = int(value)
        except (TypeError, ValueError):
            raise ValueError("Invalid attendance value")
    if value in CODE_TO_STATUS:
        return int(value)
    raise ValueError("Invalid attendance value")


def attendance_status(value):
    return CODE_TO_STATUS[normalize_attendance(value)]


def _timestamp(value):
    # Migration defaults make this non-null in normal databases.  The fallback
    # also keeps helper functions usable with historical/test fixtures.
    return value or datetime.datetime.min.replace(tzinfo=datetime.timezone.utc)


def unified_attendance_records(
    student_id=None,
    classroom_id=None,
    date=None,
    start_date=None,
    end_date=None,
    include_logs=True,
):
    """Return one latest attendance value per student/class/date.

    Both tables can contain historical rows for the same day.  The row with the
    newest ``attendance_updated_at`` wins; an Attendance_Log row wins an exact timestamp
    tie because it is the canonical representation.  Statistics can disable the
    log stream with ``include_logs=False`` when that class mode is unavailable;
    canonical Attendance_Log rows remain independent of that mode.
    """
    attendance_qs = Attendance_Log.objects.all()
    log_qs = Log.objects.all() if include_logs else Log.objects.none()
    if student_id is not None:
        attendance_qs = attendance_qs.filter(student_id=student_id)
        log_qs = log_qs.filter(student_id=student_id)
    if classroom_id is not None:
        attendance_qs = attendance_qs.filter(classroom_id=classroom_id)
        log_qs = log_qs.filter(logged_by_id=classroom_id)
    if date is not None:
        attendance_qs = attendance_qs.filter(date=date)
        log_qs = log_qs.filter(date=date)
    if start_date is not None:
        attendance_qs = attendance_qs.filter(date__gte=start_date)
        log_qs = log_qs.filter(date__gte=start_date)
    if end_date is not None:
        attendance_qs = attendance_qs.filter(date__lte=end_date)
        log_qs = log_qs.filter(date__lte=end_date)

    # Keep the newest row from each source for each day before comparing the
    # sources.  This also makes duplicate historical rows deterministic.
    attendance_candidates = {}
    for row in attendance_qs:
        key = (row.student_id, row.classroom_id, row.date)
        candidate = (_timestamp(row.attendance_updated_at), 1, row.attendance_log_id, row)
        if key not in attendance_candidates or candidate[:3] > attendance_candidates[key][:3]:
            attendance_candidates[key] = candidate

    log_candidates = {}
    for row in log_qs:
        key = (row.student_id, row.logged_by_id, row.date)
        candidate = (_timestamp(row.attendance_updated_at), 0, row.log_id, row)
        if key not in log_candidates or candidate[:3] > log_candidates[key][:3]:
            log_candidates[key] = candidate

    records = []
    for key in set(attendance_candidates) | set(log_candidates):
        attendance_candidate = attendance_candidates.get(key)
        log_candidate = log_candidates.get(key)
        candidates = [c for c in (attendance_candidate, log_candidate) if c is not None]
        chosen = max(candidates, key=lambda candidate: candidate[:3])
        _, _, _, row = chosen
        if attendance_candidate is not None and chosen is attendance_candidate:
            record = {
                "attendance_log_id": row.attendance_log_id,
                "log_id": log_candidate[3].log_id if log_candidate else None,
                "attendance_updated_at": row.attendance_updated_at,
            }
            code = STATUS_TO_CODE[row.status]
        else:
            record = {
                "attendance_log_id": attendance_candidate[3].attendance_log_id
                if attendance_candidate else None,
                "log_id": row.log_id,
                "attendance_updated_at": row.attendance_updated_at,
            }
            code = row.attendance
        student_id_value, classroom_id_value, day = key
        record.update(
            {
                "student_id": student_id_value,
                "classroom_id": classroom_id_value,
                "date": day,
                "attendance": attendance_status(code),
                "attendance_code": normalize_attendance(code),
            }
        )
        records.append(record)

    return sorted(records, key=lambda row: (row["student_id"], row["date"]))


def synchronize_attendance(student, classroom, date, attendance, create_partial_log=False):
    """Write the same attendance value to both representations atomically.

    Quick attendance can create a partial Log with no ranges.  Existing logs
    keep their ranges, behavior, and comments; only their attendance is changed.
    """
    code = normalize_attendance(attendance)
    status = CODE_TO_STATUS[code]
    now = timezone.now()
    with transaction.atomic():
        attendance_rows = list(
            Attendance_Log.objects.filter(
                student=student, classroom=classroom, date=date
            ).order_by("attendance_log_id")
        )
        if attendance_rows:
            attendance_log = attendance_rows[0]
            attendance_log.status = status
            attendance_log.attendance_updated_at = now
            attendance_log.save(
                update_fields=["status", "attendance_updated_at"]
            )
            Attendance_Log.objects.filter(
                student=student, classroom=classroom, date=date
            ).exclude(pk=attendance_log.pk).delete()
        else:
            attendance_log = Attendance_Log.objects.create(
                student=student,
                classroom=classroom,
                date=date,
                status=status,
                attendance_updated_at=now,
            )

        logs = list(
            Log.objects.filter(
                student=student, logged_by=classroom, date=date
            ).order_by("log_id")
        )
        for log in logs:
            log.attendance = code
            log.attendance_updated_at = now
            log.save(update_fields=["attendance", "attendance_updated_at"])

        if create_partial_log and not logs:
            Log.objects.create(
                student=student,
                logged_by=classroom,
                date=date,
                attendance=code,
                behavior=None,
                comments="",
                attendance_updated_at=now,
            )

    return attendance_log
