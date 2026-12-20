from __future__ import annotations

import re
from dataclasses import dataclass, field

from markdown_it import MarkdownIt
from mdit_py_plugins.dollarmath import dollarmath_plugin

FIGURE_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)$")


def _make_parser() -> MarkdownIt:
    parser = MarkdownIt(
        "commonmark",
        {
            "html": True,  # enable tokenization so raw HTML can be rejected explicitly
            "linkify": False,
            "typographer": False,
            "store_labels": True,
        },
    )
    parser.use(dollarmath_plugin)
    return parser


_PARSER = _make_parser()


def _attr(token, name):
    attrs = getattr(token, "attrs", None) or {}
    if isinstance(attrs, dict):
        return attrs.get(name)
    for item in attrs:
        if item and item[0] == name:
            return item[1]
    return None


def _line_of(block_token) -> int | None:
    token_map = getattr(block_token, "map", None)
    if token_map:
        return int(token_map[0]) + 1
    return None


@dataclass
class MarkdownAnalysis:
    used_figures: set[str] = field(default_factory=set)
    errors: list[str] = field(default_factory=list)


def analyze_markdown(text: str, available_figures: set[str]) -> MarkdownAnalysis:
    """Validate image references using a CommonMark parser with math support.

    Image-like strings inside inline code, fenced code or math never become
    image tokens, so they are ignored. Raw HTML, reference-style images, image
    titles, unsafe paths and missing figures are reported with line locations.
    """

    analysis = MarkdownAnalysis()
    tokens = _PARSER.parse(text)

    for block in tokens:
        line = _line_of(block)
        if block.type in {"html_block", "html_inline"}:
            analysis.errors.append(
                f"Raw HTML is not allowed ({_location(line)}). Use Markdown and inline figures instead."
            )
            continue
        if block.type == "math_block":
            continue
        children = block.children or []
        for child in children:
            if child.type in {"html_inline", "html_block"}:
                analysis.errors.append(
                    f"Raw HTML is not allowed ({_location(line)}). Use Markdown and inline figures instead."
                )
                continue
            if child.type != "image":
                continue
            label = (child.meta or {}).get("label")
            if label:
                analysis.errors.append(
                    f"Reference-style images are not allowed ({_location(line)}). "
                    "Use inline ![alt text](filename.png) syntax."
                )
                continue
            title = _attr(child, "title")
            if title:
                analysis.errors.append(
                    f"Image titles are not allowed ({_location(line)}). Use meaningful alt text instead."
                )
            src = (_attr(child, "src") or "").strip()
            alt = (child.content or "").strip()
            if not src:
                analysis.errors.append(f"Image is missing a filename ({_location(line)}).")
                continue
            if (
                "://" in src
                or src.startswith("//")
                or src.startswith("/")
                or src.startswith("data:")
                or "/" in src
                or "\\" in src
                or "%" in src
                or "?" in src
                or "#" in src
                or ":" in src
            ):
                analysis.errors.append(
                    f"Image source '{src}' is not a plain uploaded figure filename ({_location(line)}). "
                    "Remote, path and encoded references are not allowed."
                )
                continue
            if not FIGURE_NAME_RE.fullmatch(src):
                analysis.errors.append(
                    f"Image source '{src}' is not a valid figure filename ({_location(line)}). "
                    "Use lowercase letters, digits, underscores and hyphens with a .png, .jpg, .jpeg or .webp suffix."
                )
                continue
            if not alt:
                analysis.errors.append(f"Image '{src}' needs meaningful alt text ({_location(line)}).")
            elif alt == src:
                analysis.errors.append(
                    f"Image '{src}' needs alt text that describes the figure, not just its filename ({_location(line)})."
                )
            if src not in available_figures:
                analysis.errors.append(
                    f"Missing figure '{src}' referenced {_location(line)}. Upload it as a figure or fix the filename."
                )
                continue
            analysis.used_figures.add(src)
    return analysis


def _location(line: int | None) -> str:
    if line is None:
        return "in the document"
    return f"at line {line}"
