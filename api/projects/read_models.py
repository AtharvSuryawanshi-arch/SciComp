from __future__ import annotations

from projects.models import Asset, Edition


def project_status(has_live: bool, has_draft: bool, first_published_at) -> str:
    if has_live and has_draft:
        return "changes"
    if has_live:
        return "published"
    if has_draft and first_published_at is not None:
        return "unpublished"
    return "draft"


def editor_edition(project_id):
    editions = {
        edition.slot: edition for edition in Edition.objects.filter(project_id=project_id).order_by("id")
    }
    draft = editions.get(Edition.SLOT_DRAFT)
    live = editions.get(Edition.SLOT_LIVE)
    edition = draft or live
    return edition, bool(live), bool(draft)


def asset_metadata(edition):
    if edition is None:
        return []
    return list(
        Asset.objects.filter(edition=edition)
        .order_by("name")
        .values("id", "kind", "name", "byte_size", "width", "height")
    )


def edition_assets(edition):
    assets = list(Asset.objects.filter(edition=edition).defer("data").order_by("kind", "name"))
    cover = next((asset for asset in assets if asset.kind == Asset.KIND_COVER), None)
    banner = next((asset for asset in assets if asset.kind == Asset.KIND_BANNER), None)
    figures = sorted(
        (asset for asset in assets if asset.kind == Asset.KIND_FIGURE),
        key=lambda asset: asset.name,
    )
    return cover, banner, figures


def public_card_dict(project, edition, cover):
    return {
        "slug": project.slug,
        "title": edition.title,
        "summary": edition.summary,
        "tags": list(edition.tags or []),
        "author": project.owner.username,
        "firstPublishedAt": project.first_published_at,
        "lastPublishedAt": project.last_published_at,
        "githubUrl": edition.github_url,
        "cover": cover,
    }


def public_detail_dict(project, edition, cover, banner, figures):
    payload = public_card_dict(project, edition, cover)
    payload.update(
        {
            "banner": banner,
            "figures": figures,
            "explanation": edition.explanation,
            "original": edition.original,
            "explanationAssisted": edition.explanation_assisted,
        }
    )
    return payload


def editor_payload_dict(project, edition, has_live: bool, has_draft: bool, assets=None):
    if assets is None:
        assets = edition_assets(edition)
    cover, banner, figures = assets
    payload = public_detail_dict(project, edition, cover, banner, figures)
    payload.update(
        {
            "id": project.id,
            "version": project.version,
            "status": project_status(has_live, has_draft, project.first_published_at),
            "updatedAt": project.updated_at,
            "hasLive": has_live,
            "hasDraft": has_draft,
            "editionId": edition.id,
        }
    )
    return payload


def usage_bytes(user_id) -> int:
    from django.db.models import Sum

    total = (
        Asset.objects.filter(edition__project__owner_id=user_id)
        .aggregate(total=Sum("byte_size"))
        .get("total")
    )
    return int(total or 0)
