from __future__ import annotations

import re
from urllib.parse import urlsplit

from rest_framework import serializers

from common.serializers import StrictBooleanField, StrictSerializer

TAG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$")
OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")
REPO_RE = re.compile(r"^[A-Za-z0-9._-]+$")
PROJECT_STATUS_CHOICES = ["draft", "published", "changes", "unpublished"]


def normalize_github_url(value):
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if len(value) > 255:
        raise serializers.ValidationError("The GitHub URL is too long.")
    if any(ord(char) < 32 for char in value):
        raise serializers.ValidationError("The GitHub URL contains control characters.")
    parts = urlsplit(value)
    if (
        parts.scheme != "https"
        or parts.netloc != "github.com"
        or parts.query
        or parts.fragment
        or parts.username
        or parts.password
        or parts.port
    ):
        raise serializers.ValidationError(
            "Use a canonical https://github.com/OWNER/REPO URL with no credentials, port, query or fragment."
        )
    path = parts.path
    if path.endswith("/"):
        path = path[:-1]
    if (
        not path.startswith("/")
        or "//" in path
        or "%" in path
        or "\\" in path
        or "?" in value
        or "#" in value
    ):
        raise serializers.ValidationError(
            "Use a canonical https://github.com/OWNER/REPO URL with simple ASCII path components."
        )
    segments = path[1:].split("/")
    if len(segments) != 2:
        raise serializers.ValidationError("Use exactly two path segments: https://github.com/OWNER/REPO.")
    owner, repo = segments
    if (
        not OWNER_RE.fullmatch(owner)
        or not REPO_RE.fullmatch(repo)
        or repo in {".", ".."}
        or len(repo) > 100
        or not all(ord(char) < 128 for char in owner + repo)
    ):
        raise serializers.ValidationError("The owner and repository must use simple ASCII path components.")
    return f"https://github.com/{owner}/{repo}"


class RetainedSerializer(StrictSerializer):
    cover = serializers.UUIDField(allow_null=True, required=False, default=None)
    banner = serializers.UUIDField(allow_null=True, required=False, default=None)
    figures = serializers.ListField(child=serializers.UUIDField(), required=False, default=list)


class BundleMetadataSerializer(StrictSerializer):
    title = serializers.CharField(
        min_length=3,
        max_length=100,
        error_messages={
            "min_length": "Title must be between 3 and 100 characters.",
            "max_length": "Title must be between 3 and 100 characters.",
            "blank": "Title is required.",
        },
    )
    summary = serializers.CharField(
        min_length=20,
        max_length=280,
        error_messages={
            "min_length": "Summary must be between 20 and 280 characters.",
            "max_length": "Summary must be between 20 and 280 characters.",
            "blank": "Summary is required.",
        },
    )
    tags = serializers.ListField(
        child=serializers.CharField(max_length=24),
        min_length=1,
        max_length=5,
        error_messages={
            "min_length": "Add between 1 and 5 tags.",
            "max_length": "Add between 1 and 5 tags.",
        },
    )
    githubUrl = serializers.CharField(
        allow_null=True, allow_blank=True, required=False, default=None, max_length=255
    )
    explanationAssisted = StrictBooleanField(required=False, default=False)
    coverAlt = serializers.CharField(
        min_length=1,
        max_length=180,
        error_messages={
            "min_length": "Cover alt text must be between 1 and 180 characters.",
            "max_length": "Cover alt text must be between 1 and 180 characters.",
            "blank": "Cover alt text is required.",
        },
    )
    bannerAlt = serializers.CharField(
        min_length=1,
        max_length=180,
        error_messages={
            "min_length": "Banner alt text must be between 1 and 180 characters.",
            "max_length": "Banner alt text must be between 1 and 180 characters.",
            "blank": "Banner alt text is required.",
        },
    )
    retained = RetainedSerializer(required=False)

    def validate_tags(self, value):
        if len(set(value)) != len(value):
            raise serializers.ValidationError("Tags must be distinct.")
        for tag in value:
            if not TAG_RE.fullmatch(tag):
                raise serializers.ValidationError(
                    "Each tag must be 1–24 lowercase letters, digits or hyphens, with no edge hyphen."
                )
        return value

    def validate_githubUrl(self, value):
        return normalize_github_url(value)

    def validate(self, attrs):
        if "retained" not in attrs or attrs["retained"] is None:
            attrs["retained"] = {"cover": None, "banner": None, "figures": []}
        figures = attrs["retained"].get("figures") or []
        if len(set(figures)) != len(figures):
            raise serializers.ValidationError({"retained.figures": ["Retained figures must be distinct."]})
        return attrs


class BundleUploadSerializer(serializers.Serializer):
    """Schema-only description of the multipart save payload."""

    metadata = serializers.CharField(
        help_text=(
            "JSON string with title, summary, tags, githubUrl, explanationAssisted, "
            "coverAlt, bannerAlt and retained {cover,banner,figures}."
        )
    )
    cover = serializers.FileField(required=False, help_text="New cover image (PNG/JPEG/WebP).")
    banner = serializers.FileField(required=False, help_text="New banner image (PNG/JPEG/WebP).")
    explanation = serializers.FileField(required=False, help_text="Explanation Markdown (.md).")
    original = serializers.FileField(required=False, help_text="Original Markdown (.md).")
    figures = serializers.ListField(
        child=serializers.FileField(),
        required=False,
        help_text="Zero to twelve figure images (repeat field).",
    )


class ReasonSerializer(StrictSerializer):
    reason = serializers.CharField(max_length=500)

    def validate_reason(self, value):
        value = value.strip()
        if not 10 <= len(value) <= 500:
            raise serializers.ValidationError("Reason must be between 10 and 500 characters.")
        return value


class ProjectDeleteSerializer(ReasonSerializer):
    confirmSlug = serializers.CharField(max_length=97)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=500)

    def validate_reason(self, value):
        value = (value or "").strip()
        if value and not 10 <= len(value) <= 500:
            raise serializers.ValidationError("Reason must be between 10 and 500 characters.")
        return value


class AdminProjectDeleteSerializer(ReasonSerializer):
    confirmSlug = serializers.CharField(max_length=97)


class AdminUserDeleteSerializer(ReasonSerializer):
    confirmUsername = serializers.CharField(max_length=30)
    expectedProjectCount = serializers.IntegerField(min_value=0)


class AssetDescriptorSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()
    url = serializers.SerializerMethodField()
    width = serializers.IntegerField()
    height = serializers.IntegerField()
    alt = serializers.CharField(allow_blank=True)
    byteSize = serializers.IntegerField(source="byte_size")

    def get_url(self, obj) -> str:
        return f"/api/v1/assets/{obj.id}/"


class PublicCardSerializer(serializers.Serializer):
    slug = serializers.CharField()
    title = serializers.CharField()
    summary = serializers.CharField()
    tags = serializers.ListField(child=serializers.CharField())
    author = serializers.CharField()
    firstPublishedAt = serializers.DateTimeField()
    lastPublishedAt = serializers.DateTimeField(allow_null=True)
    githubUrl = serializers.CharField(allow_null=True, allow_blank=True)
    cover = AssetDescriptorSerializer()


class PublicDetailSerializer(PublicCardSerializer):
    banner = AssetDescriptorSerializer()
    figures = AssetDescriptorSerializer(many=True)
    explanation = serializers.CharField()
    original = serializers.CharField()
    explanationAssisted = serializers.BooleanField()


class EditorPayloadSerializer(PublicDetailSerializer):
    id = serializers.UUIDField()
    version = serializers.IntegerField()
    status = serializers.ChoiceField(choices=PROJECT_STATUS_CHOICES)
    updatedAt = serializers.DateTimeField()
    hasLive = serializers.BooleanField()
    hasDraft = serializers.BooleanField()
    editionId = serializers.UUIDField()
    firstPublishedAt = serializers.DateTimeField(allow_null=True)
    lastPublishedAt = serializers.DateTimeField(allow_null=True)


class OwnerProjectListSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    slug = serializers.CharField()
    title = serializers.CharField()
    status = serializers.ChoiceField(choices=PROJECT_STATUS_CHOICES)
    version = serializers.IntegerField()
    updatedAt = serializers.DateTimeField()


class OwnerProjectPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    page = serializers.IntegerField()
    pageSize = serializers.IntegerField()
    results = OwnerProjectListSerializer(many=True)
    usageBytes = serializers.IntegerField()


class AdminUserSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    username = serializers.CharField()
    role = serializers.ChoiceField(choices=["member", "admin"])
    joinedAt = serializers.DateTimeField()
    projectCount = serializers.IntegerField()


class AdminUserPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    page = serializers.IntegerField()
    pageSize = serializers.IntegerField()
    results = AdminUserSerializer(many=True)


class AdminProjectSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    slug = serializers.CharField()
    author = serializers.CharField()
    title = serializers.CharField()
    status = serializers.ChoiceField(choices=PROJECT_STATUS_CHOICES)
    version = serializers.IntegerField()
    updatedAt = serializers.DateTimeField()


class AdminProjectPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    page = serializers.IntegerField()
    pageSize = serializers.IntegerField()
    results = AdminProjectSerializer(many=True)


class AdminActivitySerializer(serializers.Serializer):
    id = serializers.UUIDField()
    actor = serializers.UUIDField()
    actorUsername = serializers.CharField()
    action = serializers.CharField()
    targetType = serializers.CharField()
    targetId = serializers.UUIDField()
    reason = serializers.CharField(allow_blank=True)
    affectedProjectCount = serializers.IntegerField()
    createdAt = serializers.DateTimeField()


class AdminActivityPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    page = serializers.IntegerField()
    pageSize = serializers.IntegerField()
    results = AdminActivitySerializer(many=True)


class TagSerializer(serializers.Serializer):
    tag = serializers.CharField()
    count = serializers.IntegerField()


class PublicCardPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    page = serializers.IntegerField()
    pageSize = serializers.IntegerField()
    results = PublicCardSerializer(many=True)


class DeleteSuccessSerializer(serializers.Serializer):
    pass
