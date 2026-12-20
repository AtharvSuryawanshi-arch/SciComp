from __future__ import annotations

import pytest
from rest_framework.test import APIClient

from accounts.models import User, UsernameReservation
from accounts.tests.helpers import DEFAULT_PASSWORD, login_user, register_user
from moderation.models import AuditEvent
from projects.models import Asset, Project
from projects.tests.helpers import create_bundle

pytestmark = pytest.mark.django_db


def make_admin(username="site_admin"):
    user = User.objects.create_user(username=username, password=DEFAULT_PASSWORD, role=User.ROLE_ADMIN)
    client = APIClient()
    response = login_user(client, username, DEFAULT_PASSWORD)
    assert response.status_code == 200
    return user, client


def test_admin_lists_and_activity_are_searchable_and_paginated():
    member_client = APIClient()
    register_user(member_client, "list_member")
    payload = create_bundle(member_client).json()
    admin, admin_client = make_admin()

    users = admin_client.get("/api/v1/admin/users/")
    assert users.status_code == 200
    body = users.json()
    assert body["pageSize"] == 25
    assert any(item["username"] == "list_member" for item in body["results"])
    assert next(item for item in body["results"] if item["username"] == "list_member")["projectCount"] == 1
    filtered = admin_client.get("/api/v1/admin/users/?q=list_member").json()
    assert filtered["count"] == 1
    assert admin_client.get("/api/v1/admin/users/?q=missing").json()["count"] == 0

    projects = admin_client.get("/api/v1/admin/projects/?q=heated").json()
    assert projects["count"] == 1
    row = projects["results"][0]
    assert row["author"] == "list_member"
    assert row["slug"] == payload["slug"]
    assert row["status"] == "draft"
    assert row["title"] == payload["title"]
    assert row["version"] == 1
    assert row["updatedAt"]

    # Removing the project creates an activity event with the actor snapshot.
    deleted = admin_client.delete(
        f"/api/v1/admin/projects/{payload['id']}/",
        {"confirmSlug": payload["slug"], "reason": "Removed for a moderation exercise."},
        format="json",
        HTTP_IF_MATCH='"1"',
    )
    assert deleted.status_code == 204
    assert not Project.objects.filter(id=payload["id"]).exists()
    assert not Asset.objects.filter(edition__project_id=payload["id"]).exists()
    event = AuditEvent.objects.get(action="admin.project.remove")
    assert event.actor_id == admin.id
    assert event.actor_username == "site_admin"
    assert event.target_type == "project"
    assert str(event.target_id) == payload["id"]
    assert event.affected_project_count == 1
    activity = admin_client.get("/api/v1/admin/activity/?q=admin.project.remove").json()
    assert activity["count"] == 1
    assert activity["results"][0]["reason"] == "Removed for a moderation exercise."
    by_target = admin_client.get(f"/api/v1/admin/activity/?q={payload['id']}").json()
    assert by_target["count"] == 1
    assert member_client.get(f"/api/v1/me/projects/{payload['id']}/").status_code == 404
    assert APIClient().get(f"/api/v1/projects/{payload['slug']}/").status_code == 404


def test_admin_project_removal_requires_version_reason_and_slug():
    member_client = APIClient()
    register_user(member_client, "draft_owner")
    payload = create_bundle(member_client).json()
    _, admin_client = make_admin()
    url = f"/api/v1/admin/projects/{payload['id']}/"
    missing = admin_client.delete(
        url,
        {"confirmSlug": payload["slug"], "reason": "A sufficiently long reason."},
        format="json",
    )
    assert missing.status_code == 428
    stale = admin_client.delete(
        url,
        {"confirmSlug": payload["slug"], "reason": "A sufficiently long reason."},
        format="json",
        HTTP_IF_MATCH='"9"',
    )
    assert stale.status_code == 412
    wrong_slug = admin_client.delete(
        url,
        {"confirmSlug": "wrong-slug", "reason": "A sufficiently long reason."},
        format="json",
        HTTP_IF_MATCH='"1"',
    )
    assert wrong_slug.status_code == 400
    short_reason = admin_client.delete(
        url,
        {"confirmSlug": payload["slug"], "reason": "short"},
        format="json",
        HTTP_IF_MATCH='"1"',
    )
    assert short_reason.status_code == 400
    assert "reason" in short_reason.json()["error"]["fields"]
    assert Project.objects.filter(id=payload["id"]).exists()


def test_admin_self_removal_is_forbidden_and_own_project_requires_reason():
    admin, admin_client = make_admin()
    self_delete = admin_client.delete(
        f"/api/v1/admin/users/{admin.id}/",
        {
            "confirmUsername": admin.username,
            "expectedProjectCount": 0,
            "reason": "Trying to remove myself.",
        },
        format="json",
    )
    assert self_delete.status_code == 403
    assert self_delete.json()["error"]["code"] == "forbidden"
    assert User.objects.filter(id=admin.id).exists()
    # The admin still has ordinary author rights: create, edit and delete own project.
    created = create_bundle(admin_client)
    assert created.status_code == 201
    payload = created.json()
    url = f"/api/v1/me/projects/{payload['id']}/"
    no_reason = admin_client.delete(
        url,
        {"confirmSlug": payload["slug"]},
        format="json",
        HTTP_IF_MATCH='"1"',
    )
    assert no_reason.status_code == 400
    assert "reason" in no_reason.json()["error"]["fields"]
    with_reason = admin_client.delete(
        url,
        {"confirmSlug": payload["slug"], "reason": "Cleaning up my own demo draft."},
        format="json",
        HTTP_IF_MATCH='"1"',
    )
    assert with_reason.status_code == 204
    event = AuditEvent.objects.get(action="admin.project.remove", target_id=payload["id"])
    assert event.actor_id == admin.id
    assert event.reason == "Cleaning up my own demo draft."


def test_admin_account_removal_revokes_sessions_reserves_handle_and_audits():
    target_client = APIClient()
    register_user(target_client, "removed_member")
    target = User.objects.get(username="removed_member")
    draft = create_bundle(target_client).json()
    published = create_bundle(
        target_client,
        {
            "title": "A published target project",
            "summary": "A summary that is long enough to pass the twenty character rule.",
            "tags": ["test"],
            "githubUrl": None,
            "explanationAssisted": False,
            "coverAlt": "Cover alt text",
            "bannerAlt": "Banner alt text",
            "retained": {"cover": None, "banner": None, "figures": []},
        },
    ).json()
    assert create_bundle(target_client).status_code == 201
    assert (
        target_client.post(f"/api/v1/me/projects/{published['id']}/publish/", HTTP_IF_MATCH='"1"').status_code
        == 200
    )
    # The target has a draft, a published project and a third draft.
    expected_count = Project.objects.filter(owner=target).count()
    assert expected_count == 3
    published_asset = published["cover"]["id"]
    draft_asset = draft["cover"]["id"]
    guest = APIClient()
    assert guest.get(f"/api/v1/assets/{published_asset}/").status_code == 200
    assert target_client.get("/api/v1/me/projects/").status_code == 200

    _, admin_client = make_admin()
    url = f"/api/v1/admin/users/{target.id}/"
    # Count mismatch is a 409 and leaves everything in place.
    mismatch = admin_client.delete(
        url,
        {
            "confirmUsername": target.username,
            "expectedProjectCount": expected_count + 1,
            "reason": "Removal after a rights complaint.",
        },
        format="json",
    )
    assert mismatch.status_code == 409
    assert mismatch.json()["error"]["code"] == "count_mismatch"
    assert User.objects.filter(id=target.id).exists()
    # Missing/wrong confirmation and too-short reason are validation errors.
    wrong_name = admin_client.delete(
        url,
        {
            "confirmUsername": "someone_else",
            "expectedProjectCount": expected_count,
            "reason": "Removal after a rights complaint.",
        },
        format="json",
    )
    assert wrong_name.status_code == 400
    assert "confirmUsername" in wrong_name.json()["error"]["fields"]
    no_reason = admin_client.delete(
        url,
        {
            "confirmUsername": target.username,
            "expectedProjectCount": expected_count,
            "reason": "short",
        },
        format="json",
    )
    assert no_reason.status_code == 400
    # Correct request removes projects, sessions and the account.
    removed = admin_client.delete(
        url,
        {
            "confirmUsername": target.username,
            "expectedProjectCount": expected_count,
            "reason": "Removal after a rights complaint.",
        },
        format="json",
    )
    assert removed.status_code == 204
    assert not User.objects.filter(id=target.id).exists()
    assert not Project.objects.filter(owner_id=target.id).exists()
    assert UsernameReservation.objects.filter(username="removed_member").exists()
    assert target_client.get("/api/v1/me/projects/").status_code == 401
    assert guest.get(f"/api/v1/assets/{published_asset}/").status_code == 404
    assert guest.get(f"/api/v1/assets/{draft_asset}/").status_code == 404
    assert guest.get(f"/api/v1/projects/{published['slug']}/").status_code == 404
    assert AuditEvent.objects.filter(action="admin.account.remove", target_id=target.id).count() == 1
    event = AuditEvent.objects.get(action="admin.account.remove", target_id=target.id)
    assert event.affected_project_count == expected_count
    assert event.reason == "Removal after a rights complaint."
    assert admin_client.get("/api/v1/admin/users/").status_code == 200
    # The handle cannot be registered again.
    newcomer = APIClient()
    response = register_user_raw(newcomer, "removed_member")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "username_reserved"


def register_user_raw(client: APIClient, username: str):
    from accounts.tests.helpers import refresh_csrf

    token = refresh_csrf(client)
    response = client.post(
        "/api/v1/auth/register/",
        {
            "username": username,
            "password": DEFAULT_PASSWORD,
            "passwordConfirm": DEFAULT_PASSWORD,
        },
        format="json",
        HTTP_X_REAL_IP="203.0.113.88",
    )
    assert token
    return response
