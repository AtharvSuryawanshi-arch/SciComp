from __future__ import annotations

from django.db import connection
from django.db.models import Exists, OuterRef, Q, Subquery
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse
from rest_framework import permissions, status
from rest_framework.exceptions import UnsupportedMediaType
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from common.exceptions import ApiError
from common.pagination import list_response, paginate
from common.schema import documented
from projects import services
from projects.bundle import build_bundle  # noqa: F401 - imported for patchability in tests
from projects.models import Asset, Edition, Project
from projects.read_models import (
    edition_assets,
    project_status,
    public_card_dict,
    public_detail_dict,
    usage_bytes,
)
from projects.serializers import (
    BundleUploadSerializer,
    EditorPayloadSerializer,
    OwnerProjectListSerializer,
    OwnerProjectPageSerializer,
    ProjectDeleteSerializer,
    PublicCardPageSerializer,
    PublicCardSerializer,
    PublicDetailSerializer,
    TagSerializer,
)


def _query_text(request, name: str, max_length: int = 100) -> str:
    value = request.query_params.get(name, "").strip()
    if len(value) > max_length:
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {name: [f"Must be at most {max_length} characters."]},
        )
    return value


class ProjectListView(APIView):
    permission_classes = [permissions.AllowAny]

    @documented(
        operation_id="projects_list",
        parameters=[
            OpenApiParameter(
                "q",
                str,
                description="Case-insensitive substring search across title, summary and author handle.",
            ),
            OpenApiParameter("tag", str, description="Exact tag filter."),
            OpenApiParameter("sort", str, description="newest (default) or oldest."),
            OpenApiParameter("page", int, description="Page number starting at 1."),
        ],
        responses={200: PublicCardPageSerializer},
        summary="List published projects",
    )
    def get(self, request):
        q = _query_text(request, "q")
        tag = _query_text(request, "tag", 24)
        sort = request.query_params.get("sort", "newest")
        if sort not in {"newest", "oldest"}:
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"sort": ["Sort must be newest or oldest."]},
            )
        if tag and not services_tag_valid(tag):
            raise ApiError(
                400,
                "validation_error",
                "Validation failed.",
                {"tag": ["Tag must use lowercase letters, digits and hyphens."]},
            )
        queryset = (
            Edition.objects.filter(slot=Edition.SLOT_LIVE)
            .select_related("project", "project__owner")
            .prefetch_related(models_prefetch_cover())
        )
        if q:
            queryset = queryset.filter(
                Q(title__icontains=q) | Q(summary__icontains=q) | Q(project__owner__username__icontains=q)
            )
        if tag:
            queryset = queryset.filter(tags__contains=[tag])
        if sort == "newest":
            queryset = queryset.order_by("-project__first_published_at", "-project__id")
        else:
            queryset = queryset.order_by("project__first_published_at", "project__id")

        page_obj = paginate(request, queryset, 12)
        results = []
        for edition in page_obj.object_list:
            cover = edition.cover_assets[0] if edition.cover_assets else None
            results.append(PublicCardSerializer(public_card_dict(edition.project, edition, cover)).data)
        return Response(list_response(page_obj, results, 12))


def services_tag_valid(tag: str) -> bool:
    import re

    return bool(re.fullmatch(r"^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$", tag))


def models_prefetch_cover():
    from django.db.models import Prefetch

    return Prefetch(
        "assets",
        queryset=Asset.objects.filter(kind=Asset.KIND_COVER).defer("data"),
        to_attr="cover_assets",
    )


class TagListView(APIView):
    permission_classes = [permissions.AllowAny]

    @documented(responses={200: TagSerializer(many=True)}, summary="List live tags with counts")
    def get(self, request):
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT tag, COUNT(*) AS count
                FROM projects_edition
                CROSS JOIN LATERAL unnest(tags) AS tag
                WHERE slot = 'live'
                GROUP BY tag
                ORDER BY tag
                """
            )
            rows = cursor.fetchall()
        return Response(TagSerializer([{"tag": row[0], "count": row[1]} for row in rows], many=True).data)


class ProjectDetailView(APIView):
    permission_classes = [permissions.AllowAny]

    @documented(
        operation_id="projects_retrieve",
        responses={200: PublicDetailSerializer},
        summary="Read a published project",
    )
    def get(self, request, slug):
        edition = (
            Edition.objects.filter(slot=Edition.SLOT_LIVE, project__slug=slug)
            .select_related("project", "project__owner")
            .first()
        )
        if edition is None:
            raise ApiError(404, "not_found", "Resource not found.")
        cover, banner, figures = edition_assets(edition)
        payload = public_detail_dict(edition.project, edition, cover, banner, figures)
        return Response(PublicDetailSerializer(payload).data)


class AssetView(APIView):
    permission_classes = [permissions.AllowAny]

    @documented(
        responses={
            200: OpenApiResponse(
                response=OpenApiTypes.BINARY,
                description="Normalized static WebP image bytes.",
            )
        },
        summary="Stream a normalized WebP asset",
    )
    def get(self, request, asset_id):
        asset = (
            Asset.objects.select_related("edition", "edition__project")
            .only(
                "id",
                "data",
                "content_type",
                "byte_size",
                "edition__slot",
                "edition__project_id",
                "edition__project__owner_id",
            )
            .filter(id=asset_id)
            .first()
        )
        if asset is None:
            raise ApiError(404, "not_found", "Resource not found.")
        edition = asset.edition
        owner_id = edition.project.owner_id
        allowed = edition.slot == Edition.SLOT_LIVE or (
            request.user.is_authenticated and request.user.is_active and owner_id == request.user.id
        )
        if not allowed:
            raise ApiError(404, "not_found", "Resource not found.")
        data = bytes(asset.data)
        response = HttpResponse(data, content_type=asset.content_type)
        response["Content-Length"] = str(len(data))
        response["Content-Disposition"] = "inline"
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response


def _owner_projects_queryset(user):
    draft_title = Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_DRAFT).values("title")[:1]
    live_title = Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_LIVE).values("title")[:1]
    return (
        Project.objects.filter(owner=user)
        .annotate(
            draft_title=Subquery(draft_title),
            live_title=Subquery(live_title),
            has_draft=Exists(Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_DRAFT)),
            has_live=Exists(Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_LIVE)),
        )
        .order_by("-updated_at", "-id")
    )


def _owner_project_rows(projects):
    rows = []
    for project in projects:
        rows.append(
            {
                "id": project.id,
                "slug": project.slug,
                "title": project.draft_title or project.live_title or "",
                "status": project_status(
                    bool(project.has_live),
                    bool(project.has_draft),
                    project.first_published_at,
                ),
                "version": project.version,
                "updatedAt": project.updated_at,
            }
        )
    return rows


class MyProjectListCreateView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser]

    @documented(
        operation_id="me_projects_list",
        parameters=[OpenApiParameter("page", int, description="Page number starting at 1.")],
        responses={200: OwnerProjectPageSerializer},
        summary="List the current author's projects",
    )
    def get(self, request):
        page_obj = paginate(request, _owner_projects_queryset(request.user), 12)
        results = OwnerProjectListSerializer(_owner_project_rows(page_obj.object_list), many=True).data
        payload = list_response(page_obj, results, 12, usageBytes=usage_bytes(request.user.id))
        return Response(OwnerProjectPageSerializer(payload).data)

    @documented(
        request={"multipart/form-data": BundleUploadSerializer},
        responses={201: EditorPayloadSerializer},
        summary="Create a project with a complete draft bundle",
    )
    def post(self, request):
        project = services.create_project(request, request.user)
        response = Response(
            EditorPayloadSerializer(services.editor_payload(project)).data,
            status=status.HTTP_201_CREATED,
        )
        response["ETag"] = services.etag_for(project)
        return response


class MyProjectDetailView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, JSONParser]

    def _get_project(self, request, project_id):
        project = Project.objects.filter(id=project_id, owner_id=request.user.id).first()
        if project is None:
            raise ApiError(404, "not_found", "Resource not found.")
        return project

    @documented(
        operation_id="me_projects_retrieve",
        responses={200: EditorPayloadSerializer},
        summary="Load the editable edition (draft if present, otherwise live)",
    )
    def get(self, request, project_id):
        project = self._get_project(request, project_id)
        response = Response(EditorPayloadSerializer(services.editor_payload(project)).data)
        response["ETag"] = services.etag_for(project)
        return response

    @documented(
        request={"multipart/form-data": BundleUploadSerializer},
        responses={200: EditorPayloadSerializer},
        summary="Save a complete draft bundle, replacing the previous draft",
    )
    def put(self, request, project_id):
        expected_version = services.parse_if_match(request)
        content_type = request.META.get("CONTENT_TYPE", "")
        if not content_type.lower().startswith("multipart/form-data"):
            raise UnsupportedMediaType(detail="Saves must use multipart/form-data.")
        project = services.save_draft(request, request.user, project_id, expected_version)
        response = Response(EditorPayloadSerializer(services.editor_payload(project)).data)
        response["ETag"] = services.etag_for(project)
        return response

    @documented(
        request=ProjectDeleteSerializer,
        responses={204: None},
        summary="Permanently delete a project and all image bytes",
    )
    def delete(self, request, project_id):
        expected_version = services.parse_if_match(request)
        if request.META.get("CONTENT_TYPE", "").lower().split(";")[0] not in {
            "application/json",
            "",
        }:
            raise UnsupportedMediaType(detail="Use a JSON body with confirmSlug.")
        serializer = ProjectDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        services.delete_own_project(request.user, project_id, expected_version, serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyProjectPublishView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = []

    @documented(
        request=None,
        responses={200: EditorPayloadSerializer},
        summary="Publish the saved draft",
    )
    def post(self, request, project_id):
        expected_version = services.parse_if_match(request)
        project = services.publish_project(request.user, project_id, expected_version)
        response = Response(EditorPayloadSerializer(services.editor_payload(project)).data)
        response["ETag"] = services.etag_for(project)
        return response


class MyProjectUnpublishView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = []

    @documented(
        request=None,
        responses={200: EditorPayloadSerializer},
        summary="Unpublish the live edition",
    )
    def post(self, request, project_id):
        expected_version = services.parse_if_match(request)
        project = services.unpublish_project(request.user, project_id, expected_version)
        response = Response(EditorPayloadSerializer(services.editor_payload(project)).data)
        response["ETag"] = services.etag_for(project)
        return response
