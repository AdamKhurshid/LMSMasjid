from django.contrib import admin

# Register your models here.
from .models import *

# Register your models here
admin.site.register(User)
admin.site.register(Class)
admin.site.register(Log)
admin.site.register(Announcement)
admin.site.register(Assignment)
admin.site.register(QuranRange)
admin.site.register(Attendance_Log)
