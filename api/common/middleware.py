from __future__ import annotations

import json
import logging
import uuid
from urllib.parse import urlsplit

from django.conf import settings
from django.http import JsonResponse
from django.middleware.csrf import _does_token_match

from common.logging import request_id_var

logger = logging.getLogger("common")

SAFE_METHODS = {"GET", "HEAD", "OPTIONS", "TRACE"}


def error_json(request, status: int, code: str, message: str, fields: dict | None = None):
    request_id = getattr(request, "request_id", None) or uuid.uuid4().hex
    return JsonResponse(
        {
            "error": {
                "code": code,
                "message": message,
                "fields": fields or {},
                "requestId": request_id,
            }
        },
        status=status,
    )


class RequestIdMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request_id = uuid.uuid4().hex
        request.request_id = request_id
        # Deliberately keep the value for the rest of this worker's request
        # cycle so Django's post-response request log also carries the id.
        request_id_var.set(request_id)
        response = self.get_response(request)
        response["X-Request-ID"] = request_id
        return response


class ApiCsrfMiddleware:
    """Explicit CSRF validation for every unsafe API request.

    DRF marks APIView functions csrf_exempt, and SessionAuthentication only
    enforces CSRF for authenticated users. That would leave anonymous login and
    registration unprotected, so this middleware validates the double-submit
    token for every unsafe request under /api/.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith("/api/") and request.method not in SAFE_METHODS:
            failure = self._check(request)
            if failure is not None:
                return failure
        return self.get_response(request)

    def _check(self, request):
        header_token = request.META.get("HTTP_X_CSRFTOKEN", "")
        cookie_token = request.COOKIES.get(settings.CSRF_COOKIE_NAME, "")
        if not header_token or not cookie_token or not _does_token_match(header_token, cookie_token):
            return error_json(
                request,
                403,
                "csrf_failed",
                "A valid CSRF token is required. Refresh the session and try again.",
            )

        origin = request.META.get("HTTP_ORIGIN")
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme not in {"http", "https"} or parsed.path not in {"", "/"}:
                return error_json(request, 403, "csrf_failed", "The request origin is not allowed.")
            normalized_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
            allowed = {f"{request.scheme}://{request.get_host()}".lower()}
            allowed.update(o.rstrip("/").lower() for o in settings.CSRF_TRUSTED_ORIGINS)
            if normalized_origin not in allowed:
                return error_json(request, 403, "csrf_failed", "The request origin is not allowed.")
        return None


class ApiHeadersMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if request.path.startswith("/api/"):
            response.setdefault("X-Content-Type-Options", "nosniff")
            response.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
            response.setdefault("X-Frame-Options", "DENY")
            cache = response.get("Cache-Control", "")
            if not cache:
                response["Cache-Control"] = "no-store"
            elif "no-store" not in cache:
                response["Cache-Control"] = "no-store"
            content_type = response.get("Content-Type", "")
            if response.status_code >= 400 and "application/json" not in content_type:
                if response.status_code == 404:
                    code, message = "not_found", "Resource not found."
                elif response.status_code == 405:
                    code, message = "method_not_allowed", "Method not allowed."
                else:
                    code, message = "error", "The request could not be completed."
                json_response = error_json(request, response.status_code, code, message)
                for header in (
                    "X-Request-ID",
                    "X-Content-Type-Options",
                    "Referrer-Policy",
                    "X-Frame-Options",
                ):
                    if header in response:
                        json_response[header] = response[header]
                return json_response
        return response


class JsonServerErrorMiddleware:
    """Keep unexpected errors on API routes in the documented JSON envelope."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        try:
            return self.get_response(request)
        except Exception:
            if not request.path.startswith("/api/"):
                raise
            logger.exception("Unhandled API error")
            return error_json(request, 500, "internal_error", "An unexpected error occurred.")


class RequestJsonLogMiddleware:
    """Reserved hook for future request-level structured logging.

    Request bodies, cookies, passwords and document contents are deliberately
    never logged. The access log emits only method, path, status and duration.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        logger.info(
            json.dumps(
                {
                    "method": request.method,
                    "path": request.path,
                    "status": response.status_code,
                }
            )
        )
        return response
