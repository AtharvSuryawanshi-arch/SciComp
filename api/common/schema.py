from __future__ import annotations

from django.conf import settings
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from drf_spectacular.utils import OpenApiExample, OpenApiResponse, extend_schema

from common.serializers import ErrorEnvelopeSerializer


class SessionAuthenticationScheme(OpenApiAuthenticationExtension):
    target_class = "common.authentication.SessionAuthentication"
    name = "sessionCookie"

    def get_security_definition(self, auto_schema):
        return {
            "type": "apiKey",
            "in": "cookie",
            "name": settings.SESSION_COOKIE_NAME,
            "description": "Django session cookie. Unsafe requests also need X-CSRFToken.",
        }


ERROR_EXAMPLE = OpenApiExample(
    "Validation error",
    value={
        "error": {
            "code": "validation_error",
            "message": "Validation failed.",
            "fields": {"metadata.title": ["Ensure this field has at least 3 characters."]},
            "requestId": "0f0c1f5b6e0d4a0f9d8c7b6a5e4d3c2b",
        }
    },
    response_only=True,
)

AUTH_ERROR_EXAMPLE = OpenApiExample(
    "Authentication required",
    value={
        "error": {
            "code": "unauthenticated",
            "message": "Authentication is required.",
            "fields": {},
            "requestId": "0f0c1f5b6e0d4a0f9d8c7b6a5e4d3c2b",
        }
    },
    response_only=True,
)

PRECONDITION_EXAMPLE = OpenApiExample(
    "Stale project version",
    value={
        "error": {
            "code": "stale_version",
            "message": "This project changed elsewhere. Reload saved version.",
            "fields": {},
            "requestId": "0f0c1f5b6e0d4a0f9d8c7b6a5e4d3c2b",
        }
    },
    response_only=True,
)

COMMON_ERROR_RESPONSES = {
    400: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Validation error or invalid transition.",
        examples=[ERROR_EXAMPLE],
    ),
    401: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Authentication required or invalid credentials.",
        examples=[AUTH_ERROR_EXAMPLE],
    ),
    403: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Forbidden role, CSRF failure, or forbidden operation.",
    ),
    404: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Missing or private resource.",
    ),
    409: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Conflict, invalid transition, or count mismatch.",
    ),
    412: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Stale project version.",
        examples=[PRECONDITION_EXAMPLE],
    ),
    413: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Upload or payload too large.",
    ),
    415: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Unsupported media type.",
    ),
    428: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="If-Match precondition required.",
    ),
    429: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Rate limited; see Retry-After.",
    ),
    500: OpenApiResponse(
        response=ErrorEnvelopeSerializer,
        description="Unexpected server error.",
    ),
}


def documented(responses=None, **kwargs):
    """Attach common documented error responses alongside a view's own responses."""

    merged = dict(COMMON_ERROR_RESPONSES)
    if responses:
        merged.update(responses)
    return extend_schema(responses=merged, **kwargs)
