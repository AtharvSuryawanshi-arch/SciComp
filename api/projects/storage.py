from __future__ import annotations

from projects.models import Asset


class AssetStorage:
    """Isolated image byte storage operations.

    The current implementation keeps bounded normalized WebP bytes in the
    Asset bytea column. Keeping reads and writes behind this service leaves a
    clear seam for private object storage later without changing API handlers.
    """

    def store(
        self,
        edition,
        *,
        kind: str,
        name: str,
        alt: str,
        width: int,
        height: int,
        data: bytes,
        content_type: str = "image/webp",
    ) -> Asset:
        return Asset.objects.create(
            edition=edition,
            kind=kind,
            name=name,
            alt=alt,
            width=width,
            height=height,
            byte_size=len(data),
            content_type=content_type,
            data=data,
        )

    def read_many(self, asset_ids) -> dict[str, bytes]:
        ids = list({str(asset_id) for asset_id in asset_ids})
        if not ids:
            return {}
        return {
            str(row["id"]): bytes(row["data"])
            for row in Asset.objects.filter(id__in=ids).values("id", "data")
        }


ASSET_STORAGE = AssetStorage()
