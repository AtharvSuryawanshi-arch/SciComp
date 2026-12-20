from __future__ import annotations

import uuid

from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.db import models
from django.db.models import Q


class Project(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="projects")
    slug = models.CharField(max_length=97, unique=True, editable=False)
    version = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField()
    first_published_at = models.DateTimeField(null=True, blank=True)
    last_published_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["owner", "-updated_at"], name="projects_owner_updated_idx"),
            models.Index(fields=["first_published_at", "id"], name="projects_feed_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(version__gte=1), name="projects_version_positive"),
        ]

    def __str__(self):
        return self.slug

    def save(self, *args, **kwargs):
        if self.pk and not self._state.adding:
            previous = Project.objects.filter(pk=self.pk).values_list("slug", flat=True).first()
            if previous is not None and previous != self.slug:
                raise ValueError("Project slug is immutable.")
        super().save(*args, **kwargs)


class Edition(models.Model):
    SLOT_DRAFT = "draft"
    SLOT_LIVE = "live"
    SLOT_CHOICES = [(SLOT_DRAFT, "Draft"), (SLOT_LIVE, "Live")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="editions")
    slot = models.CharField(max_length=5, choices=SLOT_CHOICES)
    title = models.CharField(max_length=100)
    summary = models.CharField(max_length=280)
    tags = ArrayField(models.CharField(max_length=24))
    github_url = models.URLField(max_length=255, null=True, blank=True)
    explanation_assisted = models.BooleanField(default=False)
    explanation = models.TextField()
    original = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["project", "slot"], name="editions_project_slot_unique"),
            models.CheckConstraint(condition=Q(slot__in=["draft", "live"]), name="editions_valid_slot"),
        ]
        indexes = [
            GinIndex(fields=["tags"], name="editions_tags_gin"),
            models.Index(fields=["slot"], name="editions_slot_idx"),
        ]

    def __str__(self):
        return f"{self.project_id}:{self.slot}"


class Asset(models.Model):
    KIND_COVER = "cover"
    KIND_BANNER = "banner"
    KIND_FIGURE = "figure"
    KIND_CHOICES = [
        (KIND_COVER, "Cover"),
        (KIND_BANNER, "Banner"),
        (KIND_FIGURE, "Figure"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    edition = models.ForeignKey(Edition, on_delete=models.CASCADE, related_name="assets")
    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    name = models.CharField(max_length=80)
    alt = models.CharField(max_length=180, blank=True, default="")
    width = models.PositiveIntegerField()
    height = models.PositiveIntegerField()
    byte_size = models.PositiveIntegerField()
    content_type = models.CharField(max_length=32, default="image/webp")
    data = models.BinaryField(editable=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["edition", "name"], name="assets_edition_name_unique"),
            models.UniqueConstraint(
                fields=["edition", "kind"],
                condition=Q(kind__in=["cover", "banner"]),
                name="assets_one_primary_per_kind",
            ),
            models.CheckConstraint(
                condition=Q(kind__in=["cover", "banner", "figure"]), name="assets_valid_kind"
            ),
            models.CheckConstraint(
                condition=Q(width__gt=0) & Q(height__gt=0) & Q(byte_size__gt=0),
                name="assets_positive_dimensions",
            ),
            models.CheckConstraint(condition=Q(content_type="image/webp"), name="assets_webp_only"),
            models.CheckConstraint(
                condition=Q(kind__in=["cover", "banner"])
                | Q(name__regex=r"^[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)$"),
                name="assets_figure_name_format",
            ),
        ]
        indexes = [models.Index(fields=["edition", "kind"], name="assets_edition_kind_idx")]

    def __str__(self):
        return f"{self.edition_id}:{self.kind}:{self.name}"
