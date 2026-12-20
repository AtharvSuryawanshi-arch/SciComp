from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping

from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger("common")


class ApiError(exceptions.APIException):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        fields: dict | None = None,
        headers: dict | None = None,
    ):
        super().__init__(detail=message, code=code)
        self.status_code = status_code
        self.error_code = code
        self.message = message
        self.fields = fields or {}
        self.headers = headers or {}


def _flatten_errors(detail, prefix=""):
    fields: dict[str, list[str]] = {}
    if isinstance(detail, Mapping):
        for key, value in detail.items():
            key_name = "nonFieldErrors" if key == "non_field_errors" else str(key)
            path = f"{prefix}.{key_name}" if prefix else key_name
            if isinstance(value, (list, tuple, Mapping)) and not isinstance(value, str):
                if isinstance(value, Mapping):
                    fields.update(_flatten_errors(value, path))
                elif value and isinstance(value[0], (Mapping, list, tuple)):
                    for index, item in enumerate(value):
                        fields.update(_flatten_errors(item, f"{path}[{index}]"))
                else:
                    fields[path] = [str(item) for item in value]
            else:
                fields[path] = [str(value)]
    elif isinstance(detail, (list, tuple)):
        fields[prefix or "nonFieldErrors"] = [str(item) for item in detail]
    else:
        fields[prefix or "nonFieldErrors"] = [str(detail)]
    return fields


def _error_response(request, status_code, code, message, fields=None, headers=None):
    request_id = getattr(request, "request_id", None) or uuid.uuid4().hex
    response = Response(
        {
            "error": {
                "code": code,
                "message": message,
                "fields": fields or {},
                "requestId": request_id,
            }
        },
        status=status_code,
    )
    for key, value in (headers or {}).items():
        response[key] = value
    return response


def api_exception_handler(exc, context):
    request = context.get("request")

    if isinstance(exc, ApiError):
        return _error_response(request, exc.status_code, exc.error_code, exc.message, exc.fields, exc.headers)

    response = drf_exception_handler(exc, context)
    if response is None:
        logger.exception("Unhandled API exception", exc_info=exc)
        return _error_response(request, 500, "internal_error", "An unexpected error occurred.")

    status_code = response.status_code
    headers = {}
    for header in ("WWW-Authenticate", "Retry-After"):
        if header in response:
            headers[header] = response[header]

    if isinstance(exc, exceptions.ValidationError):
        return _error_response(
            request, status_code, "validation_error", "Validation failed.", _flatten_errors(exc.detail)
        )
    if isinstance(exc, exceptions.NotAuthenticated):
        return _error_response(
            request,
            401,
            "unauthenticated",
            "Authentication is required.",
            headers=headers or {"WWW-Authenticate": "Session"},
        )
    if isinstance(exc, exceptions.PermissionDenied):
        return _error_response(request, 403, "forbidden", "You do not have permission to do that.")
    if isinstance(exc, exceptions.NotFound):
        return _error_response(request, 404, "not_found", "Resource not found.")
    if isinstance(exc, exceptions.MethodNotAllowed):
        return _error_response(request, 405, "method_not_allowed", "Method not allowed.")
    if isinstance(exc, exceptions.ParseError):
        return _error_response(request, 400, "invalid_json", "The request body is not valid JSON.")
    if isinstance(exc, exceptions.UnsupportedMediaType):
        return _error_response(
            request, 415, "unsupported_media_type", "The request media type is not supported."
        )
    if isinstance(exc, exceptions.Throttled):
        return _error_response(
            request,
            status.HTTP_429_TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many requests. Please wait and retry.",
            headers=headers,
        )
    if isinstance(exc, exceptions.AuthenticationFailed):
        return _error_response(
            request, 401, "unauthenticated", "Authentication is required.", headers=headers
        )

    logger.warning("Mapped API exception %s", type(exc).__name__)
    return _error_response(
        request, status_code, "error", str(getattr(exc, "detail", "The request could not be completed."))
    )
