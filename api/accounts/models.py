from __future__ import annotations

import uuid

from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import Q

USERNAME_REGEX = r"^[a-z0-9_]{3,30}$"


class UserManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, username, password, **extra_fields):
        if not username:
            raise ValueError("A username is required.")
        username = username.strip()
        role = extra_fields.pop("role", "member")
        if role not in {"member", "admin"}:
            raise ValueError("Invalid role.")
        extra_fields["is_staff"] = False
        extra_fields["is_superuser"] = False
        user = self.model(id=uuid.uuid4(), username=username, role=role, **extra_fields)
        if password is None:
            user.set_unusable_password()
        else:
            user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, username, password=None, **extra_fields):
        return self._create_user(username, password, **extra_fields)

    def create_superuser(self, username, password=None, **extra_fields):
        raise NotImplementedError(
            "Django superusers are disabled. Provision the single application administrator "
            "with the interactive bootstrap_admin management command."
        )


class User(AbstractUser):
    ROLE_MEMBER = "member"
    ROLE_ADMIN = "admin"
    ROLE_CHOICES = [(ROLE_MEMBER, "Member"), (ROLE_ADMIN, "Administrator")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    username = models.CharField(
        max_length=30,
        unique=True,
        validators=[RegexValidator(USERNAME_REGEX, "Use 3–30 lowercase letters, digits or underscores.")],
    )
    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default=ROLE_MEMBER)
    joined_at = models.DateTimeField(auto_now_add=True)

    objects = UserManager()

    class Meta(AbstractUser.Meta):
        constraints = [
            models.UniqueConstraint(
                fields=["role"], condition=Q(role="admin"), name="accounts_single_admin_role"
            ),
            models.CheckConstraint(condition=Q(is_staff=False), name="accounts_user_not_staff"),
            models.CheckConstraint(condition=Q(is_superuser=False), name="accounts_user_not_superuser"),
            models.CheckConstraint(
                condition=Q(role__in=["member", "admin"]), name="accounts_user_valid_role"
            ),
            models.CheckConstraint(
                condition=Q(username__regex=USERNAME_REGEX), name="accounts_user_username_format"
            ),
        ]


class SessionIndex(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="session_index")
    session_key = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["user", "session_key"], name="accounts_session_user_idx")]

    def __str__(self):
        return f"{self.user_id}:{self.session_key}"


class UsernameReservation(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    username = models.CharField(max_length=30, unique=True)
    removed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-removed_at"]

    def __str__(self):
        return self.username


class RegistrationCounter(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key_hash = models.CharField(max_length=64)
    window_start = models.DateTimeField()
    count = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["key_hash", "window_start"], name="accounts_reg_window_unique")
        ]
        indexes = [models.Index(fields=["window_start"], name="accounts_reg_window_idx")]

    def __str__(self):
        return f"{self.key_hash[:12]}:{self.window_start.isoformat()}:{self.count}"
