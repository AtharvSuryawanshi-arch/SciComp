from __future__ import annotations

import re
import uuid

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from django.utils.text import slugify

from accounts.models import UsernameReservation
from accounts.services import revoke_user_sessions
from common.exceptions import ApiError
from moderation.services import record_event
from projects.bundle import PreparedBundle, build_bundle
from projects.markdown import analyze_markdown
from projects.models import Asset, Edition, Project
from projects.read_models import (
    asset_metadata,
    edition_assets,
    editor_edition,
    editor_payload_dict,
    project_status,
)
from projects.storage import ASSET_STORAGE

User = get_user_model()

MAX_PROJECTS_PER_USER = 30
MAX_ACCOUNT_ASSET_BYTES = 256 * 1024 * 1024


def parse_if_match(request) -> int:
    raw = request.headers.get("If-Match")
    if raw is None or not raw.strip():
        raise ApiError(
            428,
            "precondition_required",
            "An If-Match header with the quoted project version is required.",
        )
    match = re.fullmatch(r'"(\d+)"', raw.strip())
    if not match:
        raise ApiError(
            400,
            "invalid_if_match",
            'If-Match must be a quoted project version, for example "3".',
        )
    return int(match.group(1))


def etag_for(project: Project) -> str:
    return f'"{project.version}"'


def _lock_accounts(*user_ids):
    ids = {user_id for user_id in user_ids if user_id is not None}
    if not ids:
        return {}
    users = list(User.objects.select_for_update().filter(id__in=ids).order_by("id"))
    return {user.id: user for user in users}


def _locked_project(project_id, owner_id=None):
    queryset = Project.objects.select_for_update().filter(id=project_id)
    if owner_id is not None:
        queryset = queryset.filter(owner_id=owner_id)
    return queryset.first()


def _locked_editions(project_id):
    editions = {
        edition.slot: edition
        for edition in Edition.objects.select_for_update().filter(project_id=project_id).order_by("id")
    }
    return editions.get(Edition.SLOT_DRAFT), editions.get(Edition.SLOT_LIVE)


def _check_version(project: Project, expected_version: int):
    if project.version != expected_version:
        raise ApiError(
            412,
            "stale_version",
            "This project changed elsewhere. Reload saved version.",
        )


def _active_account(locked, user_id) -> User:
    user = locked.get(user_id)
    if user is None or not user.is_active:
        raise ApiError(401, "unauthenticated", "Authentication is required.")
    return user


def _create_edition(project, bundle: PreparedBundle, retained_data: dict[str, bytes] | None = None):
    edition = Edition.objects.create(
        project=project,
        slot=Edition.SLOT_DRAFT,
        title=bundle.title,
        summary=bundle.summary,
        tags=bundle.tags,
        github_url=bundle.github_url,
        explanation_assisted=bundle.explanation_assisted,
        explanation=bundle.explanation,
        original=bundle.original,
    )
    plans = [bundle.cover, bundle.banner, *bundle.figures]
    retained_data = retained_data or {}
    for plan in plans:
        if plan.retained_id is not None:
            data = retained_data.get(plan.retained_id)
            if data is None:
                raise ApiError(
                    412,
                    "stale_version",
                    "A retained image is no longer available. Reload saved version.",
                )
        else:
            data = plan.data
            if data is None:
                raise ApiError(
                    400, "validation_error", "Validation failed.", {"files": ["A file is missing."]}
                )
        ASSET_STORAGE.store(
            edition,
            kind=plan.kind,
            name=plan.name,
            alt=plan.alt,
            width=plan.width,
            height=plan.height,
            data=data,
            content_type="image/webp",
        )
    return edition


def _preflight_editor_project(actor: User, project_id):
    if not actor.is_active:
        raise ApiError(401, "unauthenticated", "Authentication is required.")
    project = Project.objects.select_related("owner").filter(id=project_id, owner_id=actor.id).first()
    if project is None:
        raise ApiError(404, "not_found", "Resource not found.")
    edition, _, _ = editor_edition(project.id)
    if edition is None:
        raise ApiError(404, "not_found", "Resource not found.")
    return project, edition


def create_project(request, actor: User) -> Project:
    bundle = build_bundle(request, editor_assets=None)
    return create_project_from_bundle(actor, bundle)


def create_project_from_bundle(actor: User, bundle: PreparedBundle) -> Project:
    project_id = uuid.uuid4()
    base = slugify(bundle.title, allow_unicode=False)[:64].strip("-") or "project"
    slug = f"{base}-{project_id.hex}"
    now = timezone.now()

    with transaction.atomic():
        locked = _lock_accounts(actor.id)
        account = _active_account(locked, actor.id)
        if Project.objects.filter(owner_id=account.id).count() >= MAX_PROJECTS_PER_USER:
            raise ApiError(
                400,
                "quota_exceeded",
                f"Project limit reached ({MAX_PROJECTS_PER_USER}). Delete a project before creating another.",
                {"projects": [f"Project limit reached ({MAX_PROJECTS_PER_USER})."]},
            )
        existing_total = (
            Asset.objects.filter(edition__project__owner_id=account.id)
            .aggregate(total=Sum("byte_size"))
            .get("total")
            or 0
        )
        new_total = sum(plan.byte_size for plan in [bundle.cover, bundle.banner, *bundle.figures])
        if existing_total + new_total > MAX_ACCOUNT_ASSET_BYTES:
            raise ApiError(
                400,
                "quota_exceeded",
                "Account image storage would exceed 256 MiB. Delete projects or figures to free space.",
                {"files": ["Account image storage would exceed 256 MiB."]},
            )
        project = Project.objects.create(
            id=project_id,
            owner=account,
            slug=slug,
            version=1,
            updated_at=now,
        )
        _create_edition(project, bundle)
    return project


def save_draft(request, actor: User, project_id, expected_version: int) -> Project:
    preflight_project, preflight_edition = _preflight_editor_project(actor, project_id)
    _check_version(preflight_project, expected_version)
    bundle = build_bundle(request, editor_assets=asset_metadata(preflight_edition))
    now = timezone.now()

    with transaction.atomic():
        locked = _lock_accounts(actor.id)
        account = _active_account(locked, actor.id)
        project = _locked_project(project_id, owner_id=account.id)
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        _check_version(project, expected_version)
        draft, live = _locked_editions(project.id)
        editor = draft or live
        if editor is None:
            raise ApiError(404, "not_found", "Resource not found.")

        # Recheck retained asset references against the locked editor edition.
        current_meta = {
            str(item["id"]): item
            for item in Asset.objects.filter(edition=editor).values(
                "id", "kind", "name", "byte_size", "width", "height"
            )
        }
        for plan in [bundle.cover, bundle.banner, *bundle.figures]:
            if plan.retained_id is not None:
                meta = current_meta.get(plan.retained_id)
                if meta is None or meta["kind"] != plan.kind or meta["name"] != plan.name:
                    raise ApiError(
                        412,
                        "stale_version",
                        "A retained image changed. Reload saved version.",
                    )

        # Recheck references inside the lock using the locked names.
        available_names = {plan.name for plan in bundle.figures if plan.kind == Asset.KIND_FIGURE}
        for field_name, text in (
            ("explanation", bundle.explanation),
            ("original", bundle.original),
        ):
            analysis = analyze_markdown(text, available_names)
            if analysis.errors:
                raise ApiError(400, "validation_error", "Validation failed.", {field_name: analysis.errors})

        old_draft_id = draft.id if draft else None
        other_total = (
            Asset.objects.filter(edition__project__owner_id=account.id)
            .exclude(edition_id=old_draft_id)
            .aggregate(total=Sum("byte_size"))
            .get("total")
            or 0
        )
        new_total = sum(plan.byte_size for plan in [bundle.cover, bundle.banner, *bundle.figures])
        if other_total + new_total > MAX_ACCOUNT_ASSET_BYTES:
            raise ApiError(
                400,
                "quota_exceeded",
                "Account image storage would exceed 256 MiB. Delete projects or figures to free space.",
                {"files": ["Account image storage would exceed 256 MiB."]},
            )

        retained_ids = [
            plan.retained_id
            for plan in [bundle.cover, bundle.banner, *bundle.figures]
            if plan.retained_id is not None
        ]
        retained_data = ASSET_STORAGE.read_many(retained_ids)

        if draft is not None:
            draft.delete()
        _create_edition(project, bundle, retained_data=retained_data)
        project.version += 1
        project.updated_at = now
        project.save(update_fields=["version", "updated_at"])
    return project


def publish_project(actor: User, project_id, expected_version: int) -> Project:
    now = timezone.now()
    with transaction.atomic():
        locked = _lock_accounts(actor.id)
        account = _active_account(locked, actor.id)
        project = _locked_project(project_id, owner_id=account.id)
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        _check_version(project, expected_version)
        draft, live = _locked_editions(project.id)
        if draft is None:
            raise ApiError(
                409,
                "invalid_transition",
                "Publishing requires a saved draft. Save a draft before publishing.",
            )
        if live is not None:
            live.delete()
        draft.slot = Edition.SLOT_LIVE
        draft.save(update_fields=["slot"])
        if project.first_published_at is None:
            project.first_published_at = now
        project.last_published_at = now
        project.version += 1
        project.updated_at = now
        project.save(
            update_fields=[
                "first_published_at",
                "last_published_at",
                "version",
                "updated_at",
            ]
        )
    return project


def unpublish_project(actor: User, project_id, expected_version: int) -> Project:
    now = timezone.now()
    with transaction.atomic():
        locked = _lock_accounts(actor.id)
        account = _active_account(locked, actor.id)
        project = _locked_project(project_id, owner_id=account.id)
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        _check_version(project, expected_version)
        draft, live = _locked_editions(project.id)
        if live is None:
            raise ApiError(409, "invalid_transition", "Unpublishing requires a live edition.")
        if draft is not None:
            live.delete()
        else:
            live.slot = Edition.SLOT_DRAFT
            live.save(update_fields=["slot"])
        project.version += 1
        project.updated_at = now
        project.save(update_fields=["version", "updated_at"])
    return project


def delete_own_project(actor: User, project_id, expected_version: int, data) -> None:
    with transaction.atomic():
        locked = _lock_accounts(actor.id)
        account = _active_account(locked, actor.id)
        project = _locked_project(project_id, owner_id=account.id)
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        _check_version(project, expected_version)
        if data.get("confirmSlug") != project.slug:
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"confirmSlug": ["Type the exact project slug to confirm deletion."]},
            )
        if account.role == User.ROLE_ADMIN:
            reason = (data.get("reason") or "").strip()
            if not 10 <= len(reason) <= 500:
                raise ApiError(
                    400,
                    "validation_error",
                    "Validation failed.",
                    {"reason": ["Administrator removals require a 10–500 character reason."]},
                )
            record_event(
                actor=account,
                action="admin.project.remove",
                target_type="project",
                target_id=project.id,
                reason=reason,
                affected_project_count=1,
            )
        project.delete()


def admin_delete_project(actor: User, project_id, expected_version: int, data) -> None:
    owner_id = Project.objects.filter(id=project_id).values_list("owner_id", flat=True).first()
    if owner_id is None:
        raise ApiError(404, "not_found", "Resource not found.")
    with transaction.atomic():
        locked = _lock_accounts(actor.id, owner_id)
        account = _active_account(locked, actor.id)
        if account.role != User.ROLE_ADMIN:
            raise ApiError(403, "forbidden", "Administrator role required.")
        project = _locked_project(project_id)
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        _check_version(project, expected_version)
        if data.get("confirmSlug") != project.slug:
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"confirmSlug": ["Type the exact project slug to confirm deletion."]},
            )
        reason = (data.get("reason") or "").strip()
        record_event(
            actor=account,
            action="admin.project.remove",
            target_type="project",
            target_id=project.id,
            reason=reason,
            affected_project_count=1,
        )
        project.delete()


def admin_delete_user(actor: User, target_id, data) -> int:
    if actor.id == target_id:
        raise ApiError(403, "forbidden", "You cannot remove your own account.")
    with transaction.atomic():
        locked = _lock_accounts(actor.id, target_id)
        account = _active_account(locked, actor.id)
        if account.role != User.ROLE_ADMIN:
            raise ApiError(403, "forbidden", "Administrator role required.")
        if actor.id == target_id:
            raise ApiError(403, "forbidden", "You cannot remove your own account.")
        target = locked.get(target_id)
        if target is None:
            raise ApiError(404, "not_found", "Resource not found.")
        if target.role == User.ROLE_ADMIN:
            raise ApiError(403, "forbidden", "Administrator accounts cannot be removed.")
        if data.get("confirmUsername") != target.username:
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"confirmUsername": ["Type the exact handle to confirm removal."]},
            )
        projects = list(Project.objects.select_for_update().filter(owner_id=target.id).order_by("id"))
        count = len(projects)
        if count != data.get("expectedProjectCount"):
            raise ApiError(
                409,
                "count_mismatch",
                "The project count changed. Refresh the user list and retry.",
                {
                    "expectedProjectCount": [
                        f"Expected {data.get('expectedProjectCount')} projects but found {count}."
                    ]
                },
            )
        reason = (data.get("reason") or "").strip()
        revoke_user_sessions(target)
        Project.objects.filter(owner_id=target.id).delete()
        UsernameReservation.objects.filter(username=target.username).delete()
        UsernameReservation.objects.create(username=target.username)
        record_event(
            actor=account,
            action="admin.account.remove",
            target_type="user",
            target_id=target.id,
            reason=reason,
            affected_project_count=count,
        )
        target.delete()
    return count


def editor_payload(project: Project):
    edition, has_live, has_draft = editor_edition(project.id)
    if edition is None:
        raise ApiError(404, "not_found", "Resource not found.")
    assets = edition_assets(edition)
    return editor_payload_dict(project, edition, has_live, has_draft, assets=assets)


def owner_project_payload(project: Project):
    edition, has_live, has_draft = editor_edition(project.id)
    return {
        "id": project.id,
        "slug": project.slug,
        "title": edition.title if edition else "",
        "status": project_status(has_live, has_draft, project.first_published_at),
        "version": project.version,
        "updatedAt": project.updated_at,
    }
