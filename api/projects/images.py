from __future__ import annotations

import io
import warnings
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageFile, ImageOps, UnidentifiedImageError

MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_DOCUMENT_BYTES = 256 * 1024
MAX_TOTAL_RAW_BYTES = 16 * 1024 * 1024
MAX_TOTAL_NORMALIZED_BYTES = 16 * 1024 * 1024
MAX_PIXELS = 16_000_000

COVER_TARGET = (1200, 750)
BANNER_TARGET = (1800, 600)
COVER_MIN = (600, 375)
BANNER_MIN = (900, 300)
FIGURE_MAX_EDGE = 2400

IMAGE_EXTENSION_FORMAT = {
    ".png": "PNG",
    ".jpg": "JPEG",
    ".jpeg": "JPEG",
    ".webp": "WEBP",
}
ALLOWED_IMAGE_EXTENSIONS = set(IMAGE_EXTENSION_FORMAT)
WEBP_QUALITY = 88

ImageFile.LOAD_TRUNCATED_IMAGES = False


class MediaValidationError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@dataclass
class NormalizedImage:
    data: bytes
    width: int
    height: int
    byte_size: int
    content_type: str = "image/webp"


def safe_extension(filename: str) -> str:
    return Path(filename).suffix.lower()


def _check_extension(filename: str) -> str:
    extension = safe_extension(filename)
    if extension not in IMAGE_EXTENSION_FORMAT:
        raise MediaValidationError(
            "Only PNG, JPEG and WebP images are accepted. SVG, GIF, PDF, archives and other files are rejected."
        )
    return extension


def _open_for_probe(raw: bytes, extension: str):
    expected = IMAGE_EXTENSION_FORMAT[extension]
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        image = Image.open(io.BytesIO(raw))
        try:
            if image.format != expected:
                raise MediaValidationError(
                    f"The file content is {image.format or 'unknown'}, which does not match the "
                    f"{extension} extension. Rename it or upload the real format."
                )
            if getattr(image, "is_animated", False) or getattr(image, "n_frames", 1) > 1:
                raise MediaValidationError("Animated images are not accepted. Export a static frame.")
            width, height = image.size
            if width <= 0 or height <= 0:
                raise MediaValidationError("The image has invalid dimensions.")
            if width * height > MAX_PIXELS:
                raise MediaValidationError(
                    "Images are limited to 16 megapixels. Downscale the image and try again.",
                    status_code=413,
                )
            image.verify()
        except MediaValidationError:
            raise
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise MediaValidationError(
                "The image exceeds safe decompression limits. Downscale it and try again.",
                status_code=413,
            ) from exc
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
            raise MediaValidationError("The image is malformed or truncated.") from exc


def _decode_clean(raw: bytes, extension: str):
    expected = IMAGE_EXTENSION_FORMAT[extension]
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            image = Image.open(io.BytesIO(raw))
            if image.format != expected:
                raise MediaValidationError("The image content does not match its extension.")
            if getattr(image, "is_animated", False) or getattr(image, "n_frames", 1) > 1:
                raise MediaValidationError("Animated images are not accepted.")
            image.load()
            image = ImageOps.exif_transpose(image)
            if image.width * image.height > MAX_PIXELS:
                raise MediaValidationError(
                    "Images are limited to 16 megapixels.",
                    status_code=413,
                )
            has_alpha = image.mode in {"RGBA", "LA"} or (image.mode == "P" and "transparency" in image.info)
            converted = image.convert("RGBA" if has_alpha else "RGB")
            converted.info = {}
            try:
                converted.getexif().clear()
            except Exception:
                pass
            return converted
        except MediaValidationError:
            raise
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise MediaValidationError(
                "The image exceeds safe decompression limits. Downscale it and try again.",
                status_code=413,
            ) from exc
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
            raise MediaValidationError("The image is malformed or truncated.") from exc


def _encode_webp(image: Image.Image) -> NormalizedImage:
    output = io.BytesIO()
    image.save(output, format="WEBP", quality=WEBP_QUALITY, method=6, optimize=True)
    data = output.getvalue()
    return NormalizedImage(
        data=data,
        width=image.width,
        height=image.height,
        byte_size=len(data),
        content_type="image/webp",
    )


def normalize_image(raw: bytes, filename: str, kind: str) -> NormalizedImage:
    extension = _check_extension(filename)
    if len(raw) > MAX_IMAGE_BYTES:
        raise MediaValidationError("Images must be at most 4 MiB each.", status_code=413)
    if not raw:
        raise MediaValidationError("The image file is empty.")

    _open_for_probe(raw, extension)
    image = _decode_clean(raw, extension)

    if kind == "cover":
        if image.width < COVER_MIN[0] or image.height < COVER_MIN[1]:
            raise MediaValidationError(
                f"Cover artwork must be at least {COVER_MIN[0]}×{COVER_MIN[1]} after orientation."
            )
        image = ImageOps.fit(image, COVER_TARGET, method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    elif kind == "banner":
        if image.width < BANNER_MIN[0] or image.height < BANNER_MIN[1]:
            raise MediaValidationError(
                f"Banner artwork must be at least {BANNER_MIN[0]}×{BANNER_MIN[1]} after orientation."
            )
        image = ImageOps.fit(image, BANNER_TARGET, method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    elif kind == "figure":
        longest = max(image.width, image.height)
        if longest > FIGURE_MAX_EDGE:
            scale = FIGURE_MAX_EDGE / longest
            new_size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
            image = image.resize(new_size, Image.Resampling.LANCZOS)
    else:
        raise ValueError(f"Unknown image kind: {kind}")

    image.info = {}
    try:
        image.getexif().clear()
    except Exception:
        pass
    normalized = _encode_webp(image)
    if normalized.byte_size > MAX_IMAGE_BYTES:
        raise MediaValidationError(
            "The normalized image is still larger than 4 MiB. Use a simpler image.",
            status_code=413,
        )
    return normalized
