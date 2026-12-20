from __future__ import annotations

import codecs
import json
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from common.exceptions import ApiError, _flatten_errors
from projects.images import (
    ALLOWED_IMAGE_EXTENSIONS,
    MAX_DOCUMENT_BYTES,
    MAX_IMAGE_BYTES,
    MAX_TOTAL_NORMALIZED_BYTES,
    MAX_TOTAL_RAW_BYTES,
    MediaValidationError,
    NormalizedImage,
    normalize_image,
    safe_extension,
)
from projects.markdown import FIGURE_NAME_RE, analyze_markdown
from projects.serializers import BundleMetadataSerializer

ALLOWED_FIELDS = {"metadata", "cover", "banner", "explanation", "original", "figures"}
PRIMARY_FILE_FIELDS = ("cover", "banner")
DOCUMENT_FIELDS = ("explanation", "original")
RESERVED_FIGURE_STEMS = {"back1", "back2"}
MAX_FIGURES = 12
NUMERIC_MAX_REQUEST_BYTES = 18 * 1024 * 1024


@dataclass(frozen=True)
class AssetMeta:
    id: str
    kind: str
    name: str
    byte_size: int
    width: int
    height: int


@dataclass
class ImagePlan:
    kind: str
    name: str
    alt: str
    width: int
    height: int
    byte_size: int
    retained_id: str | None = None
    data: bytes | None = None


@dataclass
class PreparedBundle:
    title: str
    summary: str
    tags: list[str]
    github_url: str | None
    explanation_assisted: bool
    explanation: str
    original: str
    cover: ImagePlan
    banner: ImagePlan
    figures: list[ImagePlan] = field(default_factory=list)


class BundleErrors:
    def __init__(self):
        self.fields: dict[str, list[str]] = defaultdict(list)
        self.status = 400

    def add(self, field_name: str, message: str, status: int = 400):
        if message not in self.fields[field_name]:
            self.fields[field_name].append(message)
        self.status = max(self.status, status)

    @property
    def has_errors(self) -> bool:
        return bool(self.fields)

    def raise_if_any(self):
        if not self.fields:
            return
        fields = {key: list(value) for key, value in self.fields.items()}
        if self.status >= 413:
            raise ApiError(
                self.status,
                "payload_too_large",
                "The bundle exceeds a size or dimension limit.",
                fields,
            )
        raise ApiError(400, "validation_error", "Validation failed.", fields)


def _filename_problem(filename: str) -> str | None:
    if not filename:
        return "The file has no name."
    if filename in {".", ".."}:
        return "The filename is not valid."
    if filename.startswith("."):
        return "Hidden files are not accepted."
    if "/" in filename or "\\" in filename:
        return "Folders and paths are not accepted. Add individual files."
    if ".." in filename:
        return "Traversal-style filenames are not accepted."
    if "%" in filename:
        return "Encoded paths are not accepted. Rename the file with plain characters."
    if "://" in filename or ":" in filename:
        return "URLs and drive paths are not accepted. Add a local individual file."
    if any(ord(char) < 32 or ord(char) == 127 for char in filename):
        return "The filename contains control characters."
    return None


def _metadata_errors(detail) -> dict[str, list[str]]:
    flattened = _flatten_errors(detail)
    return {f"metadata.{key}": value for key, value in flattened.items()}


def _parse_metadata(request) -> dict[str, Any]:
    _ = request.data  # trigger multipart parsing
    data = request.data
    files = request.FILES
    keys = set(data.keys()) | set(files.keys())
    unknown = sorted(keys - ALLOWED_FIELDS)
    if unknown:
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {key: ["Unexpected field."] for key in unknown},
        )

    raw_metadata = data.get("metadata") if hasattr(data, "get") else None
    if not isinstance(raw_metadata, str) or not raw_metadata.strip():
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {"metadata": ["A JSON metadata field is required."]},
        )
    try:
        parsed = json.loads(raw_metadata)
    except (json.JSONDecodeError, TypeError):
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {"metadata": ["Metadata must be valid JSON."]},
        ) from None
    if not isinstance(parsed, dict):
        raise ApiError(
            400,
            "validation_error",
            "Validation failed.",
            {"metadata": ["Metadata must be a JSON object."]},
        )
    serializer = BundleMetadataSerializer(data=parsed)
    if not serializer.is_valid():
        raise ApiError(400, "validation_error", "Validation failed.", _metadata_errors(serializer.errors))
    return serializer.validated_data


def _single_file(files, field_name, errors: BundleErrors):
    items = files.getlist(field_name)
    if len(items) > 1:
        errors.add(field_name, "Only one file part is allowed for this slot.")
    return items[0] if items else None


def _decode_document(upload, field_name: str, errors: BundleErrors) -> str | None:
    raw = upload.read()
    if len(raw) > MAX_DOCUMENT_BYTES:
        errors.add(field_name, "Markdown documents must be at most 256 KiB.", 413)
        return None
    if raw.startswith(codecs.BOM_UTF8):
        raw = raw[len(codecs.BOM_UTF8) :]
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        errors.add(field_name, "Markdown must be strict UTF-8 without malformed bytes.")
        return None
    if "\x00" in text:
        errors.add(field_name, "Markdown must not contain NUL characters.")
        return None
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if not text.strip():
        errors.add(field_name, "Markdown documents must not be empty.")
        return None
    return text


def _plan_from_normalized(normalized: NormalizedImage, *, kind: str, name: str, alt: str) -> ImagePlan:
    return ImagePlan(
        kind=kind,
        name=name,
        alt=alt,
        width=normalized.width,
        height=normalized.height,
        byte_size=normalized.byte_size,
        data=normalized.data,
    )


def _asset_meta_map(editor_assets) -> dict[str, AssetMeta] | None:
    if editor_assets is None:
        return None
    return {
        str(asset["id"]): AssetMeta(
            id=str(asset["id"]),
            kind=asset["kind"],
            name=asset["name"],
            byte_size=asset["byte_size"],
            width=asset["width"],
            height=asset["height"],
        )
        for asset in editor_assets
    }


def build_bundle(
    request,
    *,
    editor_assets: list[dict] | None = None,
) -> PreparedBundle:
    """Validate metadata, files, Markdown and resulting figure references before locks.

    editor_assets is metadata (never bytes) for the current editor edition when
    updating an existing project, or None when creating a new project.
    """

    errors = BundleErrors()
    content_length = request.META.get("CONTENT_LENGTH")
    if content_length:
        try:
            if int(content_length) > NUMERIC_MAX_REQUEST_BYTES:
                raise ApiError(
                    413,
                    "payload_too_large",
                    "The upload must be at most 18 MiB including form overhead.",
                )
        except ValueError:
            pass

    metadata = _parse_metadata(request)
    files = request.FILES
    retained = metadata["retained"]
    editor_map = _asset_meta_map(editor_assets)

    cover_upload = _single_file(files, "cover", errors)
    banner_upload = _single_file(files, "banner", errors)
    explanation_upload = _single_file(files, "explanation", errors)
    original_upload = _single_file(files, "original", errors)
    figure_uploads = files.getlist("figures")
    if len(figure_uploads) > MAX_FIGURES:
        errors.add("figures", f"A bundle may contain at most {MAX_FIGURES} figures.", 413)

    if cover_upload is None and retained.get("cover") is None:
        errors.add("cover", "A cover image is required.")
    if cover_upload is not None and retained.get("cover") is not None:
        errors.add("cover", "Provide either a retained cover or a new cover file, not both.")
    if banner_upload is None and retained.get("banner") is None:
        errors.add("banner", "A banner image is required.")
    if banner_upload is not None and retained.get("banner") is not None:
        errors.add("banner", "Provide either a retained banner or a new banner file, not both.")
    if explanation_upload is None:
        errors.add("explanation", "An explanation Markdown file is required.")
    if original_upload is None:
        errors.add("original", "An original Markdown file is required.")

    if editor_map is None:
        if retained.get("cover") is not None:
            errors.add(
                "metadata.retained.cover",
                "Retained assets can only be used when editing an existing project.",
            )
        if retained.get("banner") is not None:
            errors.add(
                "metadata.retained.banner",
                "Retained assets can only be used when editing an existing project.",
            )
        if retained.get("figures"):
            errors.add(
                "metadata.retained.figures",
                "Retained assets can only be used when editing an existing project.",
            )

    all_uploads = [
        ("cover", cover_upload),
        ("banner", banner_upload),
        ("explanation", explanation_upload),
        ("original", original_upload),
    ] + [("figures", upload) for upload in figure_uploads]

    total_raw = 0
    for field_name, upload in all_uploads:
        if upload is None:
            continue
        problem = _filename_problem(upload.name)
        if problem:
            errors.add(field_name, f"{upload.name or 'Unnamed file'}: {problem}")
            continue
        total_raw += upload.size
        if field_name in DOCUMENT_FIELDS:
            if safe_extension(upload.name) != ".md":
                errors.add(
                    field_name,
                    f"{upload.name}: Markdown documents must use a .md filename.",
                )
            if upload.size > MAX_DOCUMENT_BYTES:
                errors.add(field_name, "Markdown documents must be at most 256 KiB.", 413)
        elif field_name in PRIMARY_FILE_FIELDS:
            if safe_extension(upload.name) not in ALLOWED_IMAGE_EXTENSIONS:
                errors.add(
                    field_name,
                    f"{upload.name}: use PNG, JPEG or WebP. SVG, GIF, PDFs and archives are not accepted.",
                )
            if upload.size > MAX_IMAGE_BYTES:
                errors.add(field_name, "Images must be at most 4 MiB each.", 413)
        else:
            if safe_extension(upload.name) not in ALLOWED_IMAGE_EXTENSIONS:
                errors.add(
                    "figures",
                    f"{upload.name}: figures must be PNG, JPEG or WebP images named like profiles.png.",
                )
            elif not FIGURE_NAME_RE.fullmatch(upload.name):
                errors.add(
                    "figures",
                    f"Figure filename '{upload.name}' is invalid. Rename it to match "
                    r"^[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)$ and add it again.",
                )
            elif upload.name.rsplit(".", 1)[0].lower() in RESERVED_FIGURE_STEMS:
                errors.add(
                    "figures",
                    f"Figure filename '{upload.name}' uses a reserved back1/back2 stem. Rename it and add it again.",
                )
            if upload.size > MAX_IMAGE_BYTES:
                errors.add("figures", "Images must be at most 4 MiB each.", 413)
    if total_raw > MAX_TOTAL_RAW_BYTES:
        errors.add("files", "The total raw files in one save must be at most 16 MiB.", 413)

    new_figure_names = [upload.name for upload in figure_uploads if upload is not None]
    seen_new_figures: set[str] = set()
    for name in new_figure_names:
        if name in seen_new_figures:
            errors.add("figures", f"Duplicate figure name '{name}'.")
        seen_new_figures.add(name)

    if errors.has_errors:
        errors.raise_if_any()

    # Validate retained references before processing expensive image bytes.
    retained_cover_plan = None
    retained_banner_plan = None
    retained_figure_names: list[str] = []
    retained_figure_plans: list[ImagePlan] = []
    if editor_map is not None:

        def lookup(retained_id, expected_kind, field_name):
            meta = editor_map.get(str(retained_id))
            if meta is None or meta.kind != expected_kind:
                errors.add(
                    field_name,
                    "That retained asset does not belong to the current editor edition.",
                )
                return None
            return meta

        if retained.get("cover") is not None:
            meta = lookup(retained["cover"], "cover", "metadata.retained.cover")
            if meta:
                retained_cover_plan = ImagePlan(
                    kind="cover",
                    name="cover",
                    alt=metadata["coverAlt"],
                    width=meta.width,
                    height=meta.height,
                    byte_size=meta.byte_size,
                    retained_id=meta.id,
                )
        if retained.get("banner") is not None:
            meta = lookup(retained["banner"], "banner", "metadata.retained.banner")
            if meta:
                retained_banner_plan = ImagePlan(
                    kind="banner",
                    name="banner",
                    alt=metadata["bannerAlt"],
                    width=meta.width,
                    height=meta.height,
                    byte_size=meta.byte_size,
                    retained_id=meta.id,
                )
        for retained_id in retained.get("figures") or []:
            meta = lookup(retained_id, "figure", "metadata.retained.figures")
            if meta:
                if meta.name in retained_figure_names:
                    errors.add("metadata.retained.figures", f"Duplicate retained figure '{meta.name}'.")
                retained_figure_names.append(meta.name)
                retained_figure_plans.append(
                    ImagePlan(
                        kind="figure",
                        name=meta.name,
                        alt="",
                        width=meta.width,
                        height=meta.height,
                        byte_size=meta.byte_size,
                        retained_id=meta.id,
                    )
                )

    overlay_names = set(retained_figure_names) & set(new_figure_names)
    for name in sorted(overlay_names):
        errors.add(
            "figures",
            f"Figure '{name}' is both retained and uploaded again. Keep one source.",
        )
    if len(retained_figure_names) + len(new_figure_names) > MAX_FIGURES:
        errors.add("figures", f"A bundle may contain at most {MAX_FIGURES} figures.", 413)

    if errors.has_errors:
        errors.raise_if_any()

    explanation = _decode_document(explanation_upload, "explanation", errors)
    original = _decode_document(original_upload, "original", errors)
    if errors.has_errors:
        errors.raise_if_any()

    def process_image(upload, field_name, kind, name, alt):
        raw = upload.read()
        try:
            normalized = normalize_image(raw, upload.name, kind)
        except MediaValidationError as exc:
            errors.add(field_name, f"{upload.name}: {exc.message}", exc.status_code)
            return None
        return _plan_from_normalized(normalized, kind=kind, name=name, alt=alt)

    cover_plan = retained_cover_plan
    if cover_upload is not None:
        cover_plan = process_image(cover_upload, "cover", "cover", "cover", metadata["coverAlt"])
    banner_plan = retained_banner_plan
    if banner_upload is not None:
        banner_plan = process_image(banner_upload, "banner", "banner", "banner", metadata["bannerAlt"])

    new_figure_plans: list[ImagePlan] = []
    for upload in figure_uploads:
        plan = process_image(upload, "figures", "figure", upload.name, "")
        if plan is not None:
            new_figure_plans.append(plan)

    resulting_figures = retained_figure_plans + new_figure_plans
    available_figure_names = {plan.name for plan in resulting_figures}
    if explanation is not None:
        analysis = analyze_markdown(explanation, available_figure_names)
        for message in analysis.errors:
            errors.add("explanation", message)
        explained_used = analysis.used_figures
    else:
        explained_used = set()
    if original is not None:
        analysis = analyze_markdown(original, available_figure_names)
        for message in analysis.errors:
            errors.add("original", message)
        original_used = analysis.used_figures
    else:
        original_used = set()
    used_figures = explained_used | original_used
    for plan in resulting_figures:
        if plan.name not in used_figures:
            errors.add(
                "figures",
                f"Figure '{plan.name}' is not used in either document. Remove it or reference it with ![alt]({plan.name}).",
            )

    total_normalized = sum(
        plan.byte_size for plan in [cover_plan, banner_plan, *resulting_figures] if plan is not None
    )
    if total_normalized > MAX_TOTAL_NORMALIZED_BYTES:
        errors.add(
            "files",
            "Normalized images in one edition must total at most 16 MiB. Remove or simplify images.",
            413,
        )

    if errors.has_errors or cover_plan is None or banner_plan is None:
        errors.raise_if_any()
        raise ApiError(
            400, "validation_error", "Validation failed.", {"files": ["The bundle is incomplete."]}
        )

    return PreparedBundle(
        title=metadata["title"],
        summary=metadata["summary"],
        tags=list(metadata["tags"]),
        github_url=metadata["githubUrl"],
        explanation_assisted=metadata["explanationAssisted"],
        explanation=explanation or "",
        original=original or "",
        cover=cover_plan,
        banner=banner_plan,
        figures=resulting_figures,
    )
