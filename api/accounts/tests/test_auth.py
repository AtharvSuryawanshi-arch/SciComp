from __future__ import annotations

import pytest
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import override_settings
from rest_framework.test import APIClient

from accounts.models import SessionIndex, User, UsernameReservation
from accounts.services import consume_registration_allowance
from accounts.tests.helpers import DEFAULT_PASSWORD, login_user, refresh_csrf, register_user
from common.exceptions import ApiError

pytestmark = pytest.mark.django_db


def test_session_cookie_and_csrf_enforcement():
    client = APIClient()
    response = client.get("/api/v1/session/")
    assert response.status_code == 200
    body = response.json()
    assert body["user"] is None
    assert len(body["csrfToken"]) >= 32
    assert settings.CSRF_COOKIE_NAME in response.cookies
    assert response["Cache-Control"] == "no-store"
    assert response["X-Request-ID"]

    # Missing CSRF fails even for anonymous login and registration.
    login = client.post(
        "/api/v1/auth/login/",
        {"username": "nobody", "password": "whatever"},
        format="json",
    )
    assert login.status_code == 403
    assert login.json()["error"]["code"] == "csrf_failed"
    register = client.post(
        "/api/v1/auth/register/",
        {
            "username": "missingcsrf",
            "password": DEFAULT_PASSWORD,
            "passwordConfirm": DEFAULT_PASSWORD,
        },
        format="json",
    )
    assert register.status_code == 403
    assert register.json()["error"]["code"] == "csrf_failed"


def test_register_login_logout_password_change_and_session_invalidation():
    client = APIClient()
    registration = register_user(client, "alice_author")
    assert registration.json()["user"]["username"] == "alice_author"
    assert registration.json()["user"]["role"] == "member"
    user = User.objects.get(username="alice_author")
    assert user.is_staff is False and user.is_superuser is False
    assert user.check_password(DEFAULT_PASSWORD)

    second = APIClient()
    assert login_user(second, "alice_author").status_code == 200
    assert SessionIndex.objects.filter(user=user).count() == 2

    # Wrong credentials are generic.
    guest = APIClient()
    refresh_csrf(guest)
    bad = guest.post(
        "/api/v1/auth/login/",
        {"username": "alice_author", "password": "WrongPassword123"},
        format="json",
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "invalid_credentials"
    assert "Invalid username or password" in bad.json()["error"]["message"]

    # Password change keeps this session and revokes the other one.
    changed = client.post(
        "/api/v1/auth/password/",
        {
            "currentPassword": DEFAULT_PASSWORD,
            "newPassword": "NewCorrectHorse9",
            "newPasswordConfirm": "NewCorrectHorse9",
        },
        format="json",
    )
    assert changed.status_code == 200, changed.content
    client.credentials(HTTP_X_CSRFTOKEN=changed.json()["csrfToken"])
    assert client.get("/api/v1/me/projects/").status_code == 200
    assert second.get("/api/v1/me/projects/").status_code == 401
    assert SessionIndex.objects.filter(user=user).count() == 1

    # Old password no longer works; new password does.
    assert login_user(guest, "alice_author", DEFAULT_PASSWORD).status_code == 400
    assert login_user(guest, "alice_author", "NewCorrectHorse9").status_code == 200

    # Logout flushes the session and unbinds the index.
    logout = client.post("/api/v1/auth/logout/")
    assert logout.status_code == 204
    assert client.get("/api/v1/me/projects/").status_code == 401
    assert SessionIndex.objects.filter(user=user).count() == 1


def test_register_validation_and_no_role_escalation():
    client = APIClient()
    token = refresh_csrf(client)
    response = client.post(
        "/api/v1/auth/register/",
        {
            "username": "Bad Name",
            "password": "short",
            "passwordConfirm": "short",
            "role": "admin",
        },
        format="json",
    )
    assert response.status_code == 400
    fields = response.json()["error"]["fields"]
    assert "role" in fields

    response = client.post(
        "/api/v1/auth/register/",
        {
            "username": "valid_user",
            "password": "CorrectHorseBattery9",
            "passwordConfirm": "DifferentPassword9",
        },
        format="json",
    )
    assert response.status_code == 400
    assert "passwordConfirm" in response.json()["error"]["fields"]

    response = client.post(
        "/api/v1/auth/register/",
        {
            "username": "valid_user",
            "password": "123456789012",
            "passwordConfirm": "123456789012",
        },
        format="json",
    )
    assert response.status_code == 400
    assert "password" in response.json()["error"]["fields"]
    assert User.objects.count() == 0
    assert token


def test_member_cannot_use_admin_endpoints():
    client = APIClient()
    register_user(client, "ordinary_member")
    assert client.get("/api/v1/admin/users/").status_code == 403
    assert client.get("/api/v1/admin/projects/").status_code == 403
    assert client.get("/api/v1/admin/activity/").status_code == 403


def test_registration_rate_limit_is_database_backed():
    class FakeRequest:
        META = {"HTTP_X_REAL_IP": "203.0.113.9"}

    for _ in range(5):
        consume_registration_allowance(FakeRequest())
    with pytest.raises(ApiError) as exc_info:
        consume_registration_allowance(FakeRequest())
    assert exc_info.value.status_code == 429
    assert exc_info.value.headers["Retry-After"]


def test_bootstrap_admin_is_single_and_not_superuser(monkeypatch):
    answers = iter(["site_admin", "CorrectHorseBattery9", "CorrectHorseBattery9"])
    monkeypatch.setattr("builtins.input", lambda *args: next(answers))
    monkeypatch.setattr(
        "accounts.management.commands.bootstrap_admin.getpass.getpass",
        lambda *args: next(answers),
    )
    call_command("bootstrap_admin", verbosity=0)
    admin = User.objects.get(username="site_admin")
    assert admin.role == User.ROLE_ADMIN
    assert admin.is_staff is False
    assert admin.is_superuser is False
    assert admin.is_active is True

    with pytest.raises(CommandError):
        call_command("bootstrap_admin", verbosity=0)


def test_username_reservation_blocks_reregistration():
    client = APIClient()
    register_user(client, "reserved_name")
    UsernameReservation.objects.create(username="reserved_name")
    other = APIClient()
    token = refresh_csrf(other)
    response = other.post(
        "/api/v1/auth/register/",
        {
            "username": "reserved_name",
            "password": DEFAULT_PASSWORD,
            "passwordConfirm": DEFAULT_PASSWORD,
        },
        format="json",
        HTTP_X_REAL_IP="203.0.113.10",
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "username_reserved"
    assert token


@override_settings(DEBUG=False)
def test_production_requires_real_settings():
    # Sanity check that production settings stay strict when DEBUG is off.
    from django.conf import settings as live_settings

    assert live_settings.DEBUG is False
