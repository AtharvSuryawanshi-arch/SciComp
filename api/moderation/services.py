from __future__ import annotations

from moderation.models import AuditEvent


def record_event(
    *,
    actor,
    action: str,
    target_type: str,
    target_id,
    reason: str = "",
    affected_project_count: int = 0,
) -> AuditEvent:
    return AuditEvent.objects.create(
        actor_id=actor.id,
        actor_username=actor.username,
        action=action,
        target_type=target_type,
        target_id=target_id,
        reason=reason,
        affected_project_count=affected_project_count,
    )
