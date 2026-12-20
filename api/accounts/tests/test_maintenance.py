from __future__ import annotations

from datetime import timedelta

import pytest
from django.contrib.sessions.backends.db import SessionStore
from django.contrib.sessions.models import Session
from django.core.management import call_command
from django.utils import timezone

from accounts.models import SessionIndex, User
from moderation.models import AuditEvent

pytestmark = pytest.mark.django_db


def test_run_maintenance_removes_expired_sessions_and_old_audit():
    user = User.objects.create_user(username="maint_user", password="CorrectHorseBattery9")
    store = SessionStore()
    store["_auth_user_id"] = str(user.id)
    store.create()
    key = store.session_key
    SessionIndex.objects.create(user=user, session_key=key)
    Session.objects.filter(session_key=key).update(expire_date=timezone.now() - timedelta(days=1))
    SessionIndex.objects.create(user=user, session_key="missing-session")
    old = AuditEvent.objects.create(
        actor_id=user.id,
        actor_username=user.username,
        action="old.action",
        target_type="project",
        target_id=user.id,
        reason="",
    )
    AuditEvent.objects.filter(id=old.id).update(created_at=timezone.now() - timedelta(days=181))
    fresh = AuditEvent.objects.create(
        actor_id=user.id,
        actor_username=user.username,
        action="fresh.action",
        target_type="project",
        target_id=user.id,
        reason="",
    )

    call_command("run_maintenance", verbosity=0)

    assert not Session.objects.filter(session_key=key).exists()
    assert not SessionIndex.objects.filter(session_key="missing-session").exists()
    assert not AuditEvent.objects.filter(id=old.id).exists()
    assert AuditEvent.objects.filter(id=fresh.id).exists()
