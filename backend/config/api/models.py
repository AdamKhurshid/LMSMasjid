from django.db import models
from django.contrib.auth.models import AbstractUser


class User(AbstractUser):
    id = models.BigAutoField(primary_key=True)
    role = models.IntegerField(null = True, blank = True) #Options:  0 - Teacher, 1 - Admin, 2 - Student, 3 - Parent
    phone_number = models.CharField(max_length=15, blank=True, null=True)
    parents = models.JSONField(list, blank=True, null=True) #List of user IDs (of parents)
    children = models.JSONField(list, blank=True, null=True) #List of user IDs (of children)
    email_daily_report = models.BooleanField(default=False)
    email_trimester_report = models.BooleanField(default=False)
    email_report_card = models.BooleanField(default=False)


class Availability(models.Model):
    user = models.ForeignKey(User,on_delete=models.CASCADE,related_name='availabilities')
    start_time = models.DateTimeField()
    end_time = models.DateTimeField()
    is_booked = models.BooleanField(default=False)

    class Meta:
        ordering = ['start_time']

    def __str__(self):
        return f"{self.user} ({self.start_time} - {self.end_time})"

class Audit_Log(models.Model):
    audit_log_id = models.BigAutoField(primary_key=True)
    corresponding_user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="audit_log")
    action_type = models.CharField(max_length=1000)
    affected_table = models.CharField(max_length=1000)
    record_id = models.IntegerField()
    timestamp = models.DateTimeField()

class Class(models.Model):
    class_id = models.BigAutoField(primary_key=True)
    teachers = models.JSONField(list, null=True) #List of teacher IDs
    students = models.JSONField(list, blank = True, null=True) #List of student IDs
    class_name = models.CharField(max_length=255, blank=True, null=True)
    program = models.CharField(max_length=255, blank=True, null=True)
    schedule = models.CharField(max_length=255, blank=True, null=True)
    room = models.CharField(max_length=255, blank=True, null=True)
    status = models.BooleanField(default = True)
    #schedule_days = models.CharField(max_length=255)
    #start_time = models.TimeField()
    #end_time = models.TimeField()

class Assignment(models.Model):
    assignment_id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name="assignments")
    classroom = models.ForeignKey(Class, on_delete=models.CASCADE, related_name="assignments")

    assignment_type = models.CharField(max_length=100) # e.g. "QuranRange" — identifies which detail model (if any) belongs to this assignment
    date_assigned = models.DateField()
    date_due = models.DateField()
    completed = models.BooleanField(default = False) # True - Completed   False - Not completed
    score = models.IntegerField(null=True, blank=True) # 0 - 100
    weight = models.IntegerField(default = 1) # Weighting factor (not used in calculations yet)


class QuranRange(models.Model):
    assignment = models.ForeignKey(Assignment, related_name="quran_ranges", on_delete=models.CASCADE)

    passed = models.BooleanField(null=True, blank=True)
    log_type = models.IntegerField(null=True, blank=True) # 0 - "Reading"   1 - "Memorization"   2 - "Review"
    surah = models.PositiveSmallIntegerField()
    ayah_init = models.PositiveSmallIntegerField()
    ayah_final = models.PositiveSmallIntegerField()


class Attendance_Log(models.Model):
    ATTENDANCE_CHOICES = [
        ("Present", "Present"),
        ("Absent", "Absent"),
        ("Excused Absence", "Excused Absence"),
    ]

    attendance_log_id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name="attendance_logs")
    classroom = models.ForeignKey(Class, on_delete=models.CASCADE, related_name="attendance_logs")

    status = models.CharField(max_length=20, choices=ATTENDANCE_CHOICES, default="Present")
    date = models.DateField()


class Report_Card(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name="report_card")
    classroom = models.ForeignKey(Class, on_delete=models.CASCADE, related_name="student_report_card")
    behavior_score= models.IntegerField()  #Out of 5
    reading_score = models.IntegerField()  #Out of 5
    review_score = models.IntegerField()  #Out of 5
    memorization_score = models.IntegerField()  #Out of 5
    attendance_score = models.IntegerField()  #Out of 5
    trimester = models.IntegerField() #Out of 3
    date = models.DateField()

class Announcement(models.Model):
    announcement_id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=255)
    detail = models.CharField(max_length=1000)
    date = models.DateField()