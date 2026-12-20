from __future__ import annotations

import copy
import json
from pathlib import Path

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from accounts.tests.helpers import (
    DEFAULT_PASSWORD,
    login_user,
    refresh_csrf,
    register_user,
)

FIXTURE_DIR = Path(settings.BASE_DIR) / "fixtures" / "heat_equation"

HEAT_METADATA = {
    "title": "Why does a heated rod cool down?",
    "summary": (
        "Follow a cooling rod from a familiar observation to an exact solution of the "
        "one-dimensional heat equation."
    ),
    "tags": ["pde", "python", "heat-transfer"],
    "githubUrl": None,
    "explanationAssisted": True,
    "coverAlt": "Temperature profiles flattening over time",
    "bannerAlt": "A family of decaying sine curves on a fixed interval",
    "retained": {"cover": None, "banner": None, "figures": []},
}


def fixture_bytes(name: str) -> bytes:
    return (FIXTURE_DIR / name).read_bytes()


def uploaded(name: str, content: bytes, content_type: str = "image/png") -> SimpleUploadedFile:
    return SimpleUploadedFile(name, content, content_type=content_type)


def metadata_copy(**overrides):
    metadata = copy.deepcopy(HEAT_METADATA)
    for key, value in overrides.items():
        metadata[key] = value
    return metadata


def bundle_data(metadata=None, *, include_cover=True, include_banner=True, figures=True):
    data = {"metadata": json.dumps(metadata or metadata_copy())}
    if include_cover:
        data["cover"] = uploaded("back1.png", fixture_bytes("back1.png"))
    if include_banner:
        data["banner"] = uploaded("back2.png", fixture_bytes("back2.png"))
    data["explanation"] = uploaded("mkd1.md", fixture_bytes("mkd1.md"), "text/markdown")
    data["original"] = uploaded("mkd2.md", fixture_bytes("mkd2.md"), "text/markdown")
    if figures:
        data["figures"] = [uploaded("profiles.png", fixture_bytes("profiles.png"))]
    return data


def create_bundle(client: APIClient, metadata=None):
    return client.post(
        "/api/v1/me/projects/",
        bundle_data(metadata),
        format="multipart",
    )


def retained_from_payload(payload: dict) -> dict:
    return {
        "cover": payload["cover"]["id"],
        "banner": payload["banner"]["id"],
        "figures": [figure["id"] for figure in payload["figures"]],
    }


def update_bundle(
    client: APIClient,
    payload: dict,
    *,
    explanation_text: str | None = None,
    original_text: str | None = None,
    metadata_overrides=None,
    if_match: int | None = None,
    figures=True,
    include_cover=False,
    include_banner=False,
):
    metadata = metadata_copy()
    metadata["title"] = payload["title"]
    metadata["summary"] = payload["summary"]
    metadata["tags"] = payload["tags"]
    metadata["githubUrl"] = payload["githubUrl"]
    metadata["explanationAssisted"] = payload["explanationAssisted"]
    metadata["coverAlt"] = payload["cover"]["alt"]
    metadata["bannerAlt"] = payload["banner"]["alt"]
    metadata["retained"] = retained_from_payload(payload)
    if metadata_overrides:
        metadata.update(metadata_overrides)
    data = {"metadata": json.dumps(metadata)}
    if explanation_text is None:
        explanation_text = payload["explanation"]
    if original_text is None:
        original_text = payload["original"]
    data["explanation"] = uploaded("mkd1.md", explanation_text.encode("utf-8"), "text/markdown")
    data["original"] = uploaded("mkd2.md", original_text.encode("utf-8"), "text/markdown")
    headers = {}
    if if_match is not None:
        headers["HTTP_IF_MATCH"] = f'"{if_match}"'
    response = client.put(
        f"/api/v1/me/projects/{payload['id']}/",
        data,
        format="multipart",
        **headers,
    )
    return response


__all__ = [
    "DEFAULT_PASSWORD",
    "HEAT_METADATA",
    "bundle_data",
    "create_bundle",
    "fixture_bytes",
    "login_user",
    "metadata_copy",
    "refresh_csrf",
    "register_user",
    "retained_from_payload",
    "update_bundle",
    "uploaded",
]
