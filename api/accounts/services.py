from __future__ import annotations

import hashlib
import hmac
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, update_session_auth_hash
from django.contrib.auth import login as django_login
from django.contrib.auth import logout as django_logout
from django.contrib.auth.password_validation import validate_password
from django.contrib.sessions.models import Session
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from accounts.models import RegistrationCounter, SessionIndex, User, UsernameReservation
from common.exceptions import ApiError


def session_payload(request):
    user = request.user
    token = get_token(request)
    if user is not None and user.is_authenticated:
        user_payload = {
            "id": str(user.id),
            "username": user.username,
            "role": user.role,
        }
    else:
        user_payload = None
    return {"user": user_payload, "csrfToken": token}


def _bind_session(user, session_key: str):
    if not session_key:
        return
    SessionIndex.objects.update_or_create(session_key=session_key, defaults={"user": user})


def _unbind_session(session_key: str | None):
    if session_key:
        SessionIndex.objects.filter(session_key=session_key).delete()


def bind_current_session(request, user):
    _bind_session(user, request.session.session_key)


def login_user(request, user, old_session_key: str | None = None):
    django_login(request, user)
    if old_session_key and old_session_key != request.session.session_key:
        _unbind_session(old_session_key)
        Session.objects.filter(session_key=old_session_key).delete()
    bind_current_session(request, user)


def logout_user(request):
    key = request.session.session_key
    django_logout(request)
    _unbind_session(key)


def client_ip(request) -> str:
    real_ip = request.META.get("HTTP_X_REAL_IP")
    if real_ip:
        return real_ip.strip()
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "unknown")


def _registration_key(ip: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), ip.encode(), hashlib.sha256).hexdigest()


def consume_registration_allowance(request):
    """Allow at most five registrations per IP per UTC hour, backed by Postgres."""

    key_hash = _registration_key(client_ip(request))
    now = timezone.now()
    window_start = now.replace(minute=0, second=0, microsecond=0)
    retry_after = int((window_start + timedelta(hours=1) - now).total_seconds()) + 1
    headers = {"Retry-After": str(retry_after)}

    for _ in range(3):
        try:
            with transaction.atomic():
                counter = RegistrationCounter.objects.select_for_update().get(
                    key_hash=key_hash, window_start=window_start
                )
                if counter.count >= 5:
                    raise ApiError(
                        429,
                        "rate_limited",
                        "Too many registration attempts from this address. "
                        "Please wait until the next hour and retry.",
                        headers=headers,
                    )
                counter.count += 1
                counter.save(update_fields=["count"])
                return
        except RegistrationCounter.DoesNotExist:
            try:
                with transaction.atomic():
                    RegistrationCounter.objects.create(key_hash=key_hash, window_start=window_start, count=1)
                return
            except IntegrityError:
                continue
        except IntegrityError:
            continue
    raise ApiError(
        429,
        "rate_limited",
        "Too many registration attempts from this address. Please wait and retry.",
        headers=headers,
    )


def validate_new_password(password: str, username: str):
    try:
        validate_password(password, user=User(username=username))
    except DjangoValidationError as exc:
        raise ValidationError({"password": list(exc.messages)}) from None


def register_user(*, username: str, password: str) -> User:
    with transaction.atomic():
        if UsernameReservation.objects.filter(username=username).exists():
            raise ApiError(
                409,
                "username_reserved",
                "That handle belonged to a removed account and cannot be registered again.",
                {"username": ["That handle cannot be registered."]},
            )
        try:
            return User.objects.create_user(username=username, password=password)
        except IntegrityError:
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"username": ["That username is already taken."]},
            ) from None


def authenticate_user(username: str, password: str) -> User:
    user = authenticate(username=username, password=password)
    if user is None or not user.is_active or not user.has_usable_password():
        raise ApiError(
            400,
            "invalid_credentials",
            "Invalid username or password.",
            {"password": ["Invalid username or password."]},
        )
    return user


def change_password(request, user: User, current_password: str, new_password: str):
    if not user.check_password(current_password):
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {"currentPassword": ["The current password is incorrect."]},
        )
    try:
        validate_password(new_password, user=user)
    except DjangoValidationError as exc:
        raise ApiError(
            400, "validation_error", "Validation failed.", {"newPassword": list(exc.messages)}
        ) from None

    old_key = request.session.session_key
    with transaction.atomic():
        user.set_password(new_password)
        user.save(update_fields=["password"])
        update_session_auth_hash(request, user)
        new_key = request.session.session_key
        if old_key and old_key != new_key:
            _unbind_session(old_key)
            Session.objects.filter(session_key=old_key).delete()
        _bind_session(user, new_key)
        revoke_other_sessions(user, keep_key=new_key)


def revoke_other_sessions(user: User, keep_key: str | None = None):
    queryset = SessionIndex.objects.filter(user=user)
    if keep_key:
        queryset = queryset.exclude(session_key=keep_key)
    keys = list(queryset.values_list("session_key", flat=True))
    if keys:
        Session.objects.filter(session_key__in=keys).delete()
    queryset.delete()


def revoke_user_sessions(user: User):
    keys = list(SessionIndex.objects.filter(user=user).values_list("session_key", flat=True))
    if keys:
        Session.objects.filter(session_key__in=keys).delete()
    SessionIndex.objects.filter(user=user).delete()


def cleanup_expired_sessions():
    now = timezone.now()
    expired_sessions, _ = Session.objects.filter(expire_date__lte=now).delete()
    valid_keys = set(Session.objects.values_list("session_key", flat=True))
    stale_index = SessionIndex.objects.exclude(session_key__in=valid_keys)
    stale_count = stale_index.count()
    stale_index.delete()
    old_counters, _ = RegistrationCounter.objects.filter(window_start__lt=now - timedelta(days=2)).delete()
    return {"sessions": expired_sessions, "sessionIndex": stale_count, "registrationCounters": old_counters}
