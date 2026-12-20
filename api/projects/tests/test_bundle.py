from __future__ import annotations

import io
import json

import pytest
from PIL import Image
from rest_framework.test import APIClient

from accounts.tests.helpers import register_user
from projects import images, services
from projects.models import Asset, Project
from projects.services import ASSET_STORAGE
from projects.tests.helpers import (
    bundle_data,
    create_bundle,
    fixture_bytes,
    metadata_copy,
    update_bundle,
    uploaded,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def author_client():
    client = APIClient()
    register_user(client, "author_one")
    return client


def test_upload_publish_read_and_retain_images(author_client):
    created = create_bundle(author_client)
    assert created.status_code == 201, created.content
    assert created["ETag"] == '"1"'
    payload = created.json()
    assert payload["status"] == "draft"
    assert payload["hasDraft"] is True and payload["hasLive"] is False
    assert payload["cover"]["width"] == 1200
    assert payload["cover"]["height"] == 750
    assert payload["banner"]["width"] == 1800
    assert payload["banner"]["height"] == 600
    assert payload["figures"][0]["name"] == "profiles.png"
    assert payload["figures"][0]["width"] <= 2400
    assert payload["figures"][0]["byteSize"] > 0
    assert payload["explanationAssisted"] is True
    project_id = payload["id"]
    asset_id = payload["cover"]["id"]

    # Draft cannot be read publicly, and its assets are owner-only.
    guest = APIClient()
    assert guest.get(f"/api/v1/projects/{payload['slug']}/").status_code == 404
    assert guest.get(f"/api/v1/assets/{asset_id}/").status_code == 404
    owner_asset = author_client.get(f"/api/v1/assets/{asset_id}/")
    assert owner_asset.status_code == 200
    assert owner_asset["Content-Type"] == "image/webp"
    assert owner_asset["X-Content-Type-Options"] == "nosniff"
    assert "private" in owner_asset["Cache-Control"]
    assert "no-store" in owner_asset["Cache-Control"]
    assert int(owner_asset["Content-Length"]) == len(owner_asset.content)

    # Publish requires the quoted current version.
    missing_if_match = author_client.post(f"/api/v1/me/projects/{project_id}/publish/")
    assert missing_if_match.status_code == 428
    stale = author_client.post(f"/api/v1/me/projects/{project_id}/publish/", HTTP_IF_MATCH='"99"')
    assert stale.status_code == 412
    assert stale.json()["error"]["message"] == "This project changed elsewhere. Reload saved version."

    published = author_client.post(f"/api/v1/me/projects/{project_id}/publish/", HTTP_IF_MATCH='"1"')
    assert published.status_code == 200, published.content
    assert published["ETag"] == '"2"'
    published_payload = published.json()
    assert published_payload["status"] == "published"
    assert published_payload["hasLive"] is True and published_payload["hasDraft"] is False
    assert published_payload["firstPublishedAt"]

    detail = guest.get(f"/api/v1/projects/{payload['slug']}/")
    assert detail.status_code == 200
    body = detail.json()
    assert body["title"] == "Why does a heated rod cool down?"
    assert body["author"] == "author_one"
    assert body["explanation"].startswith("## Why does the middle cool down?")
    assert body["original"].startswith("## Model")
    assert body["figures"][0]["name"] == "profiles.png"
    assert guest.get(f"/api/v1/assets/{body['figures'][0]['id']}/").status_code == 200
    assert guest.get(f"/api/v1/assets/{published_payload['banner']['id']}/").status_code == 200

    # Repeated publish without a draft is an invalid transition.
    again = author_client.post(f"/api/v1/me/projects/{project_id}/publish/", HTTP_IF_MATCH='"2"')
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "invalid_transition"

    # Edit only the original, retain every image, save as a draft.
    editor = author_client.get(f"/api/v1/me/projects/{project_id}/")
    assert editor.status_code == 200
    editor_payload = editor.json()
    assert editor_payload["editionId"] == published_payload["editionId"]
    new_original = editor_payload["original"].replace("## Model", "## Model (revised)")
    saved = update_bundle(
        author_client,
        editor_payload,
        original_text=new_original,
        if_match=2,
    )
    assert saved.status_code == 200, saved.content
    saved_payload = saved.json()
    assert saved_payload["version"] == 3
    assert saved_payload["status"] == "changes"
    assert saved_payload["hasLive"] is True and saved_payload["hasDraft"] is True
    assert saved_payload["cover"]["width"] == editor_payload["cover"]["width"]
    assert saved_payload["cover"]["alt"] == editor_payload["cover"]["alt"]
    assert saved_payload["cover"]["byteSize"] > 0
    assert saved_payload["figures"][0]["name"] == editor_payload["figures"][0]["name"]
    assert saved_payload["figures"][0]["byteSize"] == editor_payload["figures"][0]["byteSize"]
    assert saved_payload["original"].startswith("## Model (revised)")

    # The guest still sees the old edition until publication.
    old_public = guest.get(f"/api/v1/projects/{payload['slug']}/").json()
    assert old_public["original"].startswith("## Model\n")

    republished = author_client.post(f"/api/v1/me/projects/{project_id}/publish/", HTTP_IF_MATCH='"3"')
    assert republished.status_code == 200
    republished_payload = republished.json()
    assert republished_payload["version"] == 4
    assert republished_payload["firstPublishedAt"] == published_payload["firstPublishedAt"]
    new_public = guest.get(f"/api/v1/projects/{payload['slug']}/").json()
    assert new_public["original"].startswith("## Model (revised)")

    # Unpublish without a newer draft moves the live edition back to draft.
    unpublished = author_client.post(f"/api/v1/me/projects/{project_id}/unpublish/", HTTP_IF_MATCH='"4"')
    assert unpublished.status_code == 200
    assert unpublished.json()["status"] == "unpublished"
    assert unpublished.json()["hasDraft"] is True
    assert guest.get(f"/api/v1/projects/{payload['slug']}/").status_code == 404
    assert guest.get(f"/api/v1/assets/{saved_payload['banner']['id']}/").status_code == 404
    assert author_client.get(f"/api/v1/me/projects/{project_id}/").status_code == 200
    assert Project.objects.get(id=project_id).first_published_at is not None

    # Save a newer draft then unpublish: the newer draft survives and is the only edition.
    current = author_client.get(f"/api/v1/me/projects/{project_id}/").json()
    newer = update_bundle(
        author_client,
        current,
        explanation_text=current["explanation"] + "\n\nA newer draft.\n",
        metadata_overrides={"title": "A newer title"},
        if_match=5,
    )
    assert newer.status_code == 200, newer.content
    # Publish the newer draft, save another draft, then unpublish.
    pub2 = author_client.post(f"/api/v1/me/projects/{project_id}/publish/", HTTP_IF_MATCH='"6"')
    assert pub2.status_code == 200
    pub2_payload = pub2.json()
    draft2 = update_bundle(
        author_client,
        pub2_payload,
        explanation_text=pub2_payload["explanation"] + "\n\nSecond pending draft.\n",
        if_match=7,
    )
    assert draft2.status_code == 200
    unpub2 = author_client.post(f"/api/v1/me/projects/{project_id}/unpublish/", HTTP_IF_MATCH='"8"')
    assert unpub2.status_code == 200
    surviving = unpub2.json()
    assert surviving["hasLive"] is False and surviving["hasDraft"] is True
    assert "Second pending draft." in surviving["explanation"]
    assert surviving["title"] == "A newer title"


def test_stale_missing_precondition_and_rollback(author_client, monkeypatch):
    created = create_bundle(author_client).json()
    project_id = created["id"]
    first_update = update_bundle(author_client, created, if_match=1)
    assert first_update.status_code == 200
    current = first_update.json()

    # Missing If-Match is 428; old version is 412 and does not change data.
    missing = update_bundle(author_client, current)
    assert missing.status_code == 428
    stale = update_bundle(author_client, created, original_text="replaced", if_match=1)
    assert stale.status_code == 412
    assert stale.json()["error"]["code"] == "stale_version"
    unchanged = author_client.get(f"/api/v1/me/projects/{project_id}/").json()
    assert unchanged["version"] == current["version"]
    assert unchanged["original"] == current["original"]

    # A failure inside the atomic save leaves the previous draft intact.
    def explode(*args, **kwargs):
        raise RuntimeError("simulated storage failure")

    monkeypatch.setattr(ASSET_STORAGE, "store", explode)
    failed = update_bundle(
        author_client,
        current,
        explanation_text=current["explanation"] + "\n\nThis should roll back.\n",
        if_match=current["version"],
    )
    assert failed.status_code == 500
    monkeypatch.undo()
    after = author_client.get(f"/api/v1/me/projects/{project_id}/").json()
    assert after["version"] == current["version"]
    assert "This should roll back." not in after["explanation"]


def test_validation_rejections_and_permissions(author_client):
    # Missing required parts.
    missing = author_client.post(
        "/api/v1/me/projects/",
        {"metadata": json.dumps(metadata_copy())},
        format="multipart",
    )
    assert missing.status_code == 400
    fields = missing.json()["error"]["fields"]
    assert "cover" in fields and "banner" in fields
    assert "explanation" in fields and "original" in fields

    # Strict metadata rejects unknown fields and bad values.
    metadata = metadata_copy()
    metadata["unexpected"] = True
    unexpected = author_client.post(
        "/api/v1/me/projects/",
        bundle_data(metadata),
        format="multipart",
    )
    assert unexpected.status_code == 400
    assert "metadata.unexpected" in unexpected.json()["error"]["fields"]

    metadata = metadata_copy()
    metadata["title"] = "ab"
    metadata["tags"] = ["Good", "good"]
    metadata["githubUrl"] = "http://github.com/a/b"
    bad = author_client.post(
        "/api/v1/me/projects/",
        bundle_data(metadata),
        format="multipart",
    )
    assert bad.status_code == 400
    error_fields = bad.json()["error"]["fields"]
    assert "metadata.title" in error_fields
    assert "metadata.tags" in error_fields
    assert "metadata.githubUrl" in error_fields

    # Deceptive extension: PNG bytes with a JPEG filename.
    data = bundle_data()
    data["cover"] = uploaded("back1.jpg", fixture_bytes("back1.png"))
    deceptive = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert deceptive.status_code == 400
    assert "cover" in deceptive.json()["error"]["fields"]

    # Malformed UTF-8 Markdown.
    data = bundle_data()
    data["explanation"] = uploaded("mkd1.md", b"\xff\xfe\x00broken", "text/markdown")
    malformed = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert malformed.status_code == 400
    assert "explanation" in malformed.json()["error"]["fields"]

    # Missing figure reference and disallowed HTML / reference image syntax.
    data = bundle_data()
    data["explanation"] = uploaded(
        "mkd1.md",
        b'![Missing](missing.png)\n\n<img src="x.png">\n',
        "text/markdown",
    )
    unsafe = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert unsafe.status_code == 400
    messages = " ".join(unsafe.json()["error"]["fields"]["explanation"])
    assert "Missing figure" in messages
    assert "Raw HTML" in messages

    # Remote image references and reference-style images are rejected.
    data = bundle_data()
    data["explanation"] = uploaded(
        "mkd1.md",
        b"![Remote](https://example.org/a.png)\n\n![Ref][r]\n\n[r]: profiles.png\n",
        "text/markdown",
    )
    remote = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert remote.status_code == 400
    text = " ".join(remote.json()["error"]["fields"]["explanation"])
    assert "plain uploaded figure" in text
    assert "Reference-style images" in text

    # Unused figure.
    data = bundle_data()
    data["explanation"] = uploaded("mkd1.md", b"No image here.\n", "text/markdown")
    data["original"] = uploaded("mkd2.md", b"No image here either.\n", "text/markdown")
    unused = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert unused.status_code == 400
    assert any("not used" in message for message in unused.json()["error"]["fields"]["figures"])

    # Unsupported files are rejected, not silently discarded.
    data = bundle_data()
    data["figures"] = [
        uploaded("profiles.png", fixture_bytes("profiles.png")),
        uploaded("archive.zip", b"PK\x03\x04", "application/zip"),
    ]
    unknown = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert unknown.status_code == 400
    assert "figures" in unknown.json()["error"]["fields"]

    # Size and dimension limits.
    data = bundle_data()
    data["cover"] = uploaded("back1.png", fixture_bytes("back1.png") + b"0" * (4 * 1024 * 1024))
    too_big = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert too_big.status_code == 413
    assert "cover" in too_big.json()["error"]["fields"]

    # Member isolation and stale asset references from another project.
    other_client = APIClient()
    register_user(other_client, "author_two", ip="203.0.113.20")
    created = create_bundle(author_client)
    assert created.status_code == 201
    payload = created.json()
    assert other_client.get(f"/api/v1/me/projects/{payload['id']}/").status_code == 404
    assert other_client.get(f"/api/v1/me/projects/{payload['id']}/").json()["error"]["code"] == "not_found"
    other_project = create_bundle(other_client).json()
    cross = update_bundle(
        author_client,
        payload,
        metadata_overrides={
            "retained": {
                "cover": other_project["cover"]["id"],
                "banner": other_project["banner"]["id"],
                "figures": [],
            }
        },
        if_match=1,
    )
    assert cross.status_code in {400, 412}
    assert Asset.objects.filter(edition__project_id=payload["id"]).count() == 3


def test_dimension_and_total_limits(author_client, monkeypatch):
    def make_png(width: int, height: int) -> bytes:
        buffer = io.BytesIO()
        Image.new("RGB", (width, height), (200, 200, 200)).save(buffer, format="PNG")
        return buffer.getvalue()

    monkeypatch.setattr(images, "MAX_PIXELS", 100)
    data = bundle_data()
    data["cover"] = uploaded("back1.png", make_png(11, 11))
    oversized = author_client.post("/api/v1/me/projects/", data, format="multipart")
    assert oversized.status_code == 413
    assert "cover" in oversized.json()["error"]["fields"]


def test_quota_limits(author_client, monkeypatch):
    monkeypatch.setattr(services, "MAX_PROJECTS_PER_USER", 1)
    first = create_bundle(author_client)
    assert first.status_code == 201
    second = create_bundle(author_client)
    assert second.status_code == 400
    assert second.json()["error"]["code"] == "quota_exceeded"
    monkeypatch.undo()

    monkeypatch.setattr(services, "MAX_ACCOUNT_ASSET_BYTES", 1)
    other = APIClient()
    register_user(other, "quota_user", ip="203.0.113.30")
    too_much = create_bundle(other)
    assert too_much.status_code == 400
    assert too_much.json()["error"]["code"] == "quota_exceeded"


def test_admin_cannot_read_private_draft(author_client):
    payload = create_bundle(author_client).json()
    from accounts.models import User

    admin = User.objects.create_user(
        username="site_admin", password="CorrectHorseBattery9", role=User.ROLE_ADMIN
    )
    admin_client = APIClient()
    refresh = admin_client.get("/api/v1/session/").json()
    admin_client.credentials(HTTP_X_CSRFTOKEN=refresh["csrfToken"])
    login = admin_client.post(
        "/api/v1/auth/login/",
        {"username": admin.username, "password": "CorrectHorseBattery9"},
        format="json",
    )
    assert login.status_code == 200
    admin_client.credentials(HTTP_X_CSRFTOKEN=login.json()["csrfToken"])
    assert admin_client.get(f"/api/v1/me/projects/{payload['id']}/").status_code == 404
    assert admin_client.get(f"/api/v1/assets/{payload['cover']['id']}/").status_code == 404
    assert admin_client.get(f"/api/v1/projects/{payload['slug']}/").status_code == 404


def test_feed_search_filter_sort_and_ties(author_client):
    first = create_bundle(author_client).json()
    second = create_bundle(
        author_client, metadata_copy(title="Another heat project", tags=["other", "python"])
    ).json()
    third = create_bundle(author_client, metadata_copy(title="Third heat project", tags=["pde"])).json()
    for payload in (first, second, third):
        response = author_client.post(f"/api/v1/me/projects/{payload['id']}/publish/", HTTP_IF_MATCH='"1"')
        assert response.status_code == 200
    # Tie the publication timestamps to verify deterministic direction on both keys.
    Project.objects.update(first_published_at="2026-01-02T03:04:05Z")
    guest = APIClient()
    newest = guest.get("/api/v1/projects/?sort=newest").json()
    oldest = guest.get("/api/v1/projects/?sort=oldest").json()
    assert newest["count"] == 3
    assert [item["slug"] for item in newest["results"]] == [item["slug"] for item in oldest["results"][::-1]]
    search = guest.get("/api/v1/projects/?q=another").json()
    assert search["count"] == 1
    assert search["results"][0]["title"] == "Another heat project"
    tag = guest.get("/api/v1/projects/?tag=other").json()
    assert tag["count"] == 1
    assert guest.get("/api/v1/projects/?sort=bad").status_code == 400
    tags = guest.get("/api/v1/tags/").json()
    assert {"tag": "pde", "count": 2} in tags
    assert {"tag": "other", "count": 1} in tags


def test_asset_after_delete_is_gone(author_client):
    payload = create_bundle(author_client).json()
    author_client.post(f"/api/v1/me/projects/{payload['id']}/publish/", HTTP_IF_MATCH='"1"')
    guest = APIClient()
    assert guest.get(f"/api/v1/assets/{payload['cover']['id']}/").status_code == 200
    deleted = author_client.delete(
        f"/api/v1/me/projects/{payload['id']}/",
        {"confirmSlug": payload["slug"]},
        format="json",
        HTTP_IF_MATCH='"2"',
    )
    assert deleted.status_code == 204
    assert guest.get(f"/api/v1/assets/{payload['cover']['id']}/").status_code == 404
    assert guest.get(f"/api/v1/projects/{payload['slug']}/").status_code == 404
