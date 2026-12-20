from django.urls import path

from moderation.views import (
    AdminActivityListView,
    AdminProjectDeleteView,
    AdminProjectListView,
    AdminUserDeleteView,
    AdminUserListView,
)

urlpatterns = [
    path("admin/users/", AdminUserListView.as_view(), name="admin-user-list"),
    path("admin/users/<uuid:user_id>/", AdminUserDeleteView.as_view(), name="admin-user-delete"),
    path("admin/projects/", AdminProjectListView.as_view(), name="admin-project-list"),
    path(
        "admin/projects/<uuid:project_id>/",
        AdminProjectDeleteView.as_view(),
        name="admin-project-delete",
    ),
    path("admin/activity/", AdminActivityListView.as_view(), name="admin-activity-list"),
]
