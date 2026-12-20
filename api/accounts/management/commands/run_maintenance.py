from __future__ import annotations

from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from accounts.services import cleanup_expired_sessions
from moderation.models import AuditEvent


class Command(BaseCommand):
    help = "Delete expired sessions/index entries and audit events older than 180 days."

    def handle(self, *args, **options):
        session_report = cleanup_expired_sessions()
        cutoff = timezone.now() - timedelta(days=180)
        audit_deleted, _ = AuditEvent.objects.filter(created_at__lt=cutoff).delete()
        self.stdout.write(
            f"Removed sessions={session_report['sessions']} "
            f"session_index={session_report['sessionIndex']} "
            f"registration_counters={session_report['registrationCounters']} "
            f"audit_events={audit_deleted}"
        )
