from django.urls import include, path

from common.views import live_health, ready_health

urlpatterns = [
    path("api/v1/health/live/", live_health, name="health-live"),
    path("api/v1/health/ready/", ready_health, name="health-ready"),
    path("api/v1/", include("accounts.urls")),
    path("api/v1/", include("projects.urls")),
    path("api/v1/", include("moderation.urls")),
]
