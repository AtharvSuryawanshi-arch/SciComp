from __future__ import annotations

from django.contrib.auth import get_user_model
from django.db.models import CharField, Count, Exists, OuterRef, Q, Subquery, Value
from django.db.models.functions import Cast, Coalesce
from drf_spectacular.utils import OpenApiParameter
from rest_framework import parsers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User as AccountUser
from common.exceptions import ApiError
from common.pagination import list_response, paginate
from common.permissions import IsAdminRole
from common.schema import documented
from moderation.models import AuditEvent
from projects import services
from projects.models import Edition, Project
from projects.read_models import project_status
from projects.serializers import (
    AdminActivityPageSerializer,
    AdminActivitySerializer,
    AdminProjectDeleteSerializer,
    AdminProjectPageSerializer,
    AdminProjectSerializer,
    AdminUserDeleteSerializer,
    AdminUserPageSerializer,
    AdminUserSerializer,
)
from projects.services import admin_delete_user as admin_delete_user_service

User = get_user_model()


def _q(request):
    value = request.query_params.get("q", "").strip()
    if len(value) > 100:
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {"q": ["Search must be at most 100 characters."]},
        )
    return value


class AdminUserListView(APIView):
    permission_classes = [IsAdminRole]

    @documented(
        parameters=[
            OpenApiParameter("q", str, description="Substring search by handle."),
            OpenApiParameter("page", int, description="Page number starting at 1."),
        ],
        responses={200: AdminUserPageSerializer},
        summary="List accounts (administrator only)",
    )
    def get(self, request):
        queryset = AccountUser.objects.annotate(project_count=Count("projects")).order_by("-joined_at", "-id")
        q = _q(request)
        if q:
            queryset = queryset.filter(username__icontains=q)
        page_obj = paginate(request, queryset, 25)
        rows = [
            {
                "id": user.id,
                "username": user.username,
                "role": user.role,
                "joinedAt": user.joined_at,
                "projectCount": user.project_count,
            }
            for user in page_obj.object_list
        ]
        results = AdminUserSerializer(rows, many=True).data
        payload = list_response(page_obj, results, 25)
        return Response(AdminUserPageSerializer(payload).data)


class AdminUserDeleteView(APIView):
    permission_classes = [IsAdminRole]
    parser_classes = [parsers.JSONParser]

    @documented(
        request=AdminUserDeleteSerializer,
        responses={204: None},
        summary="Remove an account and all its projects (administrator only)",
    )
    def delete(self, request, user_id):
        serializer = AdminUserDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        admin_delete_user_service(request.user, user_id, serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminProjectListView(APIView):
    permission_classes = [IsAdminRole]

    @documented(
        parameters=[
            OpenApiParameter("q", str, description="Substring search by title, slug or author handle."),
            OpenApiParameter("page", int, description="Page number starting at 1."),
        ],
        responses={200: AdminProjectPageSerializer},
        summary="List projects (administrator only)",
    )
    def get(self, request):
        draft_title = Subquery(
            Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_DRAFT).values("title")[:1],
            output_field=CharField(),
        )
        live_title = Subquery(
            Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_LIVE).values("title")[:1],
            output_field=CharField(),
        )
        queryset = (
            Project.objects.select_related("owner")
            .annotate(
                draft_title=draft_title,
                live_title=live_title,
                current_title=Coalesce("draft_title", "live_title", Value("")),
                has_draft=Exists(Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_DRAFT)),
                has_live=Exists(Edition.objects.filter(project=OuterRef("pk"), slot=Edition.SLOT_LIVE)),
            )
            .order_by("-updated_at", "-id")
        )
        q = _q(request)
        if q:
            queryset = queryset.filter(
                Q(current_title__icontains=q) | Q(slug__icontains=q) | Q(owner__username__icontains=q)
            )
        page_obj = paginate(request, queryset, 25)
        rows = [
            {
                "id": project.id,
                "slug": project.slug,
                "author": project.owner.username,
                "title": project.current_title,
                "status": project_status(
                    bool(project.has_live),
                    bool(project.has_draft),
                    project.first_published_at,
                ),
                "version": project.version,
                "updatedAt": project.updated_at,
            }
            for project in page_obj.object_list
        ]
        results = AdminProjectSerializer(rows, many=True).data
        payload = list_response(page_obj, results, 25)
        return Response(AdminProjectPageSerializer(payload).data)


class AdminProjectDeleteView(APIView):
    permission_classes = [IsAdminRole]
    parser_classes = [parsers.JSONParser]

    @documented(
        request=AdminProjectDeleteSerializer,
        responses={204: None},
        summary="Remove any project (administrator only)",
    )
    def delete(self, request, project_id):
        expected_version = services.parse_if_match(request)
        serializer = AdminProjectDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        services.admin_delete_project(request.user, project_id, expected_version, serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminActivityListView(APIView):
    permission_classes = [IsAdminRole]

    @documented(
        parameters=[
            OpenApiParameter("q", str, description="Substring search by action or target UUID."),
            OpenApiParameter("page", int, description="Page number starting at 1."),
        ],
        responses={200: AdminActivityPageSerializer},
        summary="Read moderation activity (administrator only)",
    )
    def get(self, request):
        queryset = AuditEvent.objects.annotate(
            target_text=Cast("target_id", output_field=CharField())
        ).order_by("-created_at", "-id")
        q = _q(request)
        if q:
            queryset = queryset.filter(Q(action__icontains=q) | Q(target_text__icontains=q))
        page_obj = paginate(request, queryset, 25)
        rows = [
            {
                "id": event.id,
                "actor": event.actor_id,
                "actorUsername": event.actor_username,
                "action": event.action,
                "targetType": event.target_type,
                "targetId": event.target_id,
                "reason": event.reason,
                "affectedProjectCount": event.affected_project_count,
                "createdAt": event.created_at,
            }
            for event in page_obj.object_list
        ]
        results = AdminActivitySerializer(rows, many=True).data
        payload = list_response(page_obj, results, 25)
        return Response(AdminActivityPageSerializer(payload).data)
