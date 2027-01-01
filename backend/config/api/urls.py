from django.urls import path
from . import views
from .views import *
from . import adminViews
from .adminViews import *
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from rest_framework_simplejwt.views import TokenRefreshView
urlpatterns = [
    path('test/', views.test, name = "test"),
    path('register/', RegisterView.as_view(), name = "register"),
    path("login/", TokenObtainPairView.as_view(), name="login"),
    path('token/refresh/', TokenRefreshView.as_view()),

    path("create_class/", CreateClassView.as_view(), name="create_class"),

    path("create_class_accounts/", CreateClassAccountsView.as_view(), name="create_class_accounts"),
    path("select_classes/", FilterClasses.as_view(), name="filter_class"),
    path("current_user/", CurrentUser.as_view(), name="current_user"),
    path("announcements/", AnnouncementListView.as_view(), name="announcements"),
    path("select_students/<int:class_id>/", StudentListView.as_view(), name="student_list"),
    path("create_log/", CreateLogView.as_view(), name="create_log"),
    path("update_log/", UpdateLogView.as_view(), name="update_log"),
    path("delete_log/", DeleteLogView.as_view(), name="delete_log"),
    path("class_logs/<int:class_id>/", ClassLogsView.as_view(), name="class_logs"),
    path("get_logs/", GetLogsView.as_view(), name="get_logs"),
    path("create_assignment/", CreateAssignmentView.as_view(), name="create_assignment"),
    path("update_assignment/", UpdateAssignmentView.as_view(), name="update_assignment"),
    path("delete_assignment/", DeleteAssignmentView.as_view(), name="delete_assignment"),
    path("grade_range/", GradeRangeView.as_view(), name="grade_range"),
    path("class_assignments/<int:class_id>/", ClassAssignmentsView.as_view(), name="class_assignments"),
    path("get_assignments/", GetAssignmentsView.as_view(), name="get_assignments"),
    path("log_attendance/", LogAttendanceView.as_view(), name="log_attendance"),
    path("attendance/", GetAttendanceView.as_view(), name="attendance"),
    path("report-card/", ReportCardListCreateView.as_view(), name="report-card-list-create"),
    path("report-card/<int:id>/docx/", ReportCardDocxView.as_view(), name="report-card-docx"),
    path("report/custom/docx/", CustomRangeReportDocxView.as_view(), name="custom-range-report-docx"),
    
    path("stats/student/", StudentClassStatsView.as_view(), name="student_class_stats"),
    path("stats/class/<int:class_id>/", ClassAverageStatsView.as_view(), name="class_average_stats"),

    # Parent portal
    path("parent/children/", ParentChildrenView.as_view(), name="parent_children"),
    path("parent/notification_settings/", ParentNotificationSettingsView.as_view(), name="parent_notification_settings"),
    path("parent/assignments/", ParentAssignmentsView.as_view(), name="parent_assignments"),
    path("parent/memorization_timeline/", ParentMemorizationTimelineView.as_view(), name="parent_memorization_timeline"),
    path("conference/availability/",ConferenceAvailabilityListCreateView.as_view(),name="conference_availability_list_create"),
    path("conference/availability/<int:slot_id>/",ConferenceAvailabilityDetailView.as_view(),name="conference_availability_detail"),

    # Admin Views
    path("admin/classes/", ClassesList.as_view(), name="admin_classes"),
    path("admin/classes/bulk-import/", BulkImportClassesView.as_view(), name="admin_bulk_import_classes"),  
    path("admin/update_class/<int:id>/", UpdateClassView.as_view(), name="admin_update_class"),

    path("admin/teacher/<int:id>/", TeacherDetailView.as_view(), name="admin_teacher_detail"),
    path("admin/teachers/", TeachersListView.as_view(), name="admin_teachers_list"),
    
    path('admin/available_students/<int:class_id>/', AvailableStudentsView.as_view(), name="available_students"),
    path('admin/add_students_to_class/', AddStudentsToClassView.as_view(), name="add_students_to_class"),
    path('admin/remove_student_from_class/', RemoveStudentFromClassView.as_view(), name="remove_student_from_class"),

    path('admin/users/', AllUsersView.as_view(), name="admin_all_users"),
    path('admin/users/create/', CreateUserView.as_view(), name="admin_create_user"),
    path('admin/users/<int:id>/', AdminUserDetailView.as_view(), name="admin_user_detail"),

    path('admin/users/lookup/', UserLookupView.as_view(), name="admin_user_lookup"),
    path('admin/users/upsert/', UpsertUserView.as_view(), name="admin_upsert_user"),
    path("admin/users/bulk-import/", BulkImportUsersView.as_view(), name="admin_bulk_import_users"),
    
    ##Mysteries of Life
    path("old_create_class_accounts/", CreateClassAccounts.as_view(), name="old_create_class_accounts"), ## For some reason deleting this breaks stuff. .  .

]