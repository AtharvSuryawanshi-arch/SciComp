from django.urls import path

from accounts.views import (
    LoginView,
    LogoutView,
    PasswordChangeView,
    RegisterView,
    SessionView,
)

urlpatterns = [
    path("session/", SessionView.as_view(), name="session"),
    path("auth/register/", RegisterView.as_view(), name="register"),
    path("auth/login/", LoginView.as_view(), name="login"),
    path("auth/logout/", LogoutView.as_view(), name="logout"),
    path("auth/password/", PasswordChangeView.as_view(), name="password-change"),
]
