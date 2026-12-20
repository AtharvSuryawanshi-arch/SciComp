from __future__ import annotations

import json
from pathlib import Path

from django.conf import settings

from projects.markdown import analyze_markdown

CASES = json.loads(
    (Path(settings.BASE_DIR).parent / "shared" / "fixtures" / "markdown-cases.json").read_text()
)


def test_shared_markdown_cases_match_parser():
    for case in CASES:
        analysis = analyze_markdown(case["markdown"], set(case["available"]))
        assert sorted(analysis.used_figures) == sorted(case["used"]), case["name"]
        assert bool(analysis.errors) == case["hasError"], (case["name"], analysis.errors)
