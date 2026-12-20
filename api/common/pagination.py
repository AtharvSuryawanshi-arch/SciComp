from __future__ import annotations

from django.core.paginator import EmptyPage, PageNotAnInteger, Paginator

from common.exceptions import ApiError


def parse_page(request):
    raw = request.query_params.get("page", "1")
    try:
        page = int(raw)
    except (TypeError, ValueError):
        raise ApiError(
            400, "validation_error", "Validation failed.", {"page": ["Page must be a positive integer."]}
        ) from None
    if page < 1:
        raise ApiError(
            400, "validation_error", "Validation failed.", {"page": ["Page must be a positive integer."]}
        )
    return page


def paginate(request, queryset, page_size: int):
    page_number = parse_page(request)
    paginator = Paginator(queryset, page_size)
    try:
        page_obj = paginator.page(page_number)
    except EmptyPage:
        raise ApiError(404, "page_not_found", "That page does not exist.") from None
    except PageNotAnInteger:
        raise ApiError(
            400, "validation_error", "Validation failed.", {"page": ["Page must be a positive integer."]}
        ) from None
    return page_obj


def list_response(page_obj, results, page_size: int, **extra):
    payload = {
        "count": page_obj.paginator.count,
        "page": page_obj.number,
        "pageSize": page_size,
        "results": results,
    }
    payload.update(extra)
    return payload
