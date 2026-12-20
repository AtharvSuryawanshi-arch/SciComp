from __future__ import annotations

import io
import math
import random
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from PIL import Image, ImageDraw, ImageFont

from accounts.models import User
from projects.bundle import ImagePlan, PreparedBundle
from projects.images import normalize_image
from projects.markdown import analyze_markdown
from projects.models import Edition, Project
from projects.services import create_project_from_bundle, publish_project

FIXTURE_DIR = Path(settings.BASE_DIR) / "fixtures" / "heat_equation"

INK = (25, 26, 23)
PAPER = (250, 249, 245)
TEAL = (0, 99, 78)
ORANGE = (196, 92, 36)
GRAY = (96, 98, 92)
RULE = (214, 215, 207)

WIDTH = 1800
HEIGHT = 1100
LEFT = 170
RIGHT = 1680
TOP = 120
BOTTOM = 960


def _font(size: int = 26):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _canvas():
    image = Image.new("RGB", (WIDTH, HEIGHT), PAPER)
    draw = ImageDraw.Draw(image)
    draw.line((LEFT, BOTTOM, RIGHT, BOTTOM), fill=INK, width=4)
    draw.line((LEFT, TOP, LEFT, BOTTOM), fill=INK, width=4)
    return image, draw


def _png(image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def _axes_text(draw, x_label: str, y_label: str):
    font = _font(26)
    draw.text(((LEFT + RIGHT) // 2 - 80, BOTTOM + 70), x_label, fill=INK, font=font)
    draw.text((30, TOP - 10), y_label, fill=INK, font=font)
    for index in range(6):
        x = LEFT + (RIGHT - LEFT) * index / 5
        draw.line((x, BOTTOM, x, BOTTOM + 12), fill=INK, width=2)
        draw.text((x - 10, BOTTOM + 20), f"{index / 5:g}", fill=GRAY, font=_font(22))


def draw_random_walk():
    image, draw = _canvas()
    rng = random.Random(7)
    for color in [TEAL, GRAY, ORANGE]:
        x, y = 0, 0
        points = [(x, y)]
        for _ in range(240):
            y += rng.choice([-1, 1])
            x += 1
            points.append((x, y))
        max_abs = 16
        pixel_points = [
            (
                LEFT + (px / 240) * (RIGHT - LEFT),
                (TOP + BOTTOM) / 2 - (py / max_abs) * ((BOTTOM - TOP) / 2),
            )
            for px, py in points
        ]
        draw.line(pixel_points, fill=color, width=4)
    draw.line((LEFT, (TOP + BOTTOM) / 2, RIGHT, (TOP + BOTTOM) / 2), fill=RULE, width=2)
    _axes_text(draw, "time steps", "position")
    return _png(image)


def draw_fourier_series():
    image, draw = _canvas()
    mid = (TOP + BOTTOM) / 2
    half_height = (BOTTOM - TOP) / 2
    for n, color in [(1, GRAY), (3, ORANGE), (9, TEAL)]:
        points = []
        for step in range(400):
            x = step / 399
            value = sum(math.sin((2 * k - 1) * 2 * math.pi * x) / (2 * k - 1) for k in range(1, n + 1)) * (
                4 / math.pi
            )
            points.append((LEFT + x * (RIGHT - LEFT), mid - value * half_height * 0.75))
        draw.line(points, fill=color, width=4)
    square = []
    for step in range(400):
        x = step / 399
        value = 1 if (x % 1) < 0.5 else -1
        square.append((LEFT + x * (RIGHT - LEFT), mid - value * half_height * 0.75))
    draw.line(square, fill=INK, width=2)
    _axes_text(draw, "x", "partial sum")
    return _png(image)


def draw_graph_paths():
    image, draw = _canvas()
    nodes = {
        "A": (0.1, 0.25),
        "B": (0.3, 0.15),
        "C": (0.3, 0.55),
        "D": (0.55, 0.35),
        "E": (0.55, 0.75),
        "F": (0.78, 0.2),
        "G": (0.82, 0.6),
        "H": (0.52, 0.95),
    }
    edges = [
        ("A", "B"),
        ("A", "C"),
        ("B", "D"),
        ("C", "D"),
        ("C", "E"),
        ("D", "E"),
        ("D", "F"),
        ("E", "G"),
        ("E", "H"),
        ("F", "G"),
        ("G", "H"),
    ]

    def pixel(name):
        nx, ny = nodes[name]
        return (LEFT + nx * (RIGHT - LEFT), TOP + ny * (BOTTOM - TOP))

    for a, b in edges:
        draw.line((pixel(a), pixel(b)), fill=RULE, width=5)
    shortest = [("A", "C"), ("C", "E"), ("E", "G")]
    for a, b in shortest:
        draw.line((pixel(a), pixel(b)), fill=TEAL, width=9)
    font = _font(30)
    for name in nodes:
        px, py = pixel(name)
        draw.ellipse((px - 34, py - 34, px + 34, py + 34), fill=PAPER, outline=INK, width=4)
        draw.text((px - 10, py - 18), name, fill=INK, font=font)
    _axes_text(draw, "x", "y")
    return _png(image)


def draw_integration():
    image, draw = _canvas()

    def value(x):
        return 0.15 + 0.7 * math.sin(math.pi * x) ** 2

    mid = BOTTOM

    def to_pixel(x, y):
        return (LEFT + x * (RIGHT - LEFT), mid - y * (BOTTOM - TOP))

    def curve(x):
        return 0.15 + 0.7 * math.sin(math.pi * x) ** 2

    rectangles = 12
    for index in range(rectangles):
        x0 = index / rectangles
        x1 = (index + 1) / rectangles
        height = curve((x0 + x1) / 2)
        left_px, top_px = to_pixel(x0, height)
        right_px, bottom_px = to_pixel(x1, 0)
        draw.rectangle((left_px, top_px, right_px, bottom_px), outline=TEAL, width=3)
    points = [to_pixel(step / 300, curve(step / 300)) for step in range(301)]
    draw.line(points, fill=ORANGE, width=6)
    draw.line((LEFT, BOTTOM, RIGHT, BOTTOM), fill=INK, width=4)
    _axes_text(draw, "x", "f(x)")
    return _png(image)


def draw_gradient_descent():
    image, draw = _canvas()
    center_x = (LEFT + RIGHT) / 2
    center_y = (TOP + BOTTOM) / 2
    for ring in range(8):
        rx = 80 + ring * 85
        ry = 35 + ring * 38
        draw.ellipse(
            (center_x - rx, center_y - ry, center_x + rx, center_y + ry),
            outline=RULE,
            width=3,
        )
    x, y = 1.0, 1.0
    points = []
    for _ in range(16):
        points.append(
            (
                center_x + (x / 2.2) * (RIGHT - LEFT) * 0.45,
                center_y - (y / 2.2) * (BOTTOM - TOP) * 0.45,
            )
        )
        x -= 0.5 * x
        y -= 5.0 * y
    draw.line(points, fill=TEAL, width=5)
    for px, py in points:
        draw.ellipse((px - 9, py - 9, px + 9, py + 9), fill=ORANGE)
    _axes_text(draw, "w1", "w2")
    return _png(image)


EXPLANATIONS = {
    "random_walk": """## A coin-flipping path

Imagine a walker on a number line. Every second a coin decides whether the walker takes one step left or one step right. After many steps the exact position is unpredictable, but the spread of positions is not.

![Several one-dimensional random walks with different spreads](random-walk.png)

Each path starts at zero. After $n$ steps the typical distance from the origin grows like $\\sqrt{n}$.

## Why the spread grows

Left and right steps cancel on average, so the expected position stays at zero. Their squares do not cancel: the variance grows by one at each step. Switch to **Original** for the short derivation and a simulation.
""",
    "fourier_series": """## Building a square wave from smooth pieces

A square wave jumps abruptly, yet a sum of smooth sine curves can approach it. Each new term adds a faster wiggle and pushes the approximation closer to the flat top and bottom.

![Partial sums of the Fourier series for a square wave](fourier-series.png)

The first partial sum is simply $\\frac{4}{\\pi}\\sin(2\\pi x)$. Adding the third and ninth terms sharpens the corners. The remaining overshoot near a jump is known as the Gibbs phenomenon.

## What to look for

More terms reduce the error almost everywhere away from the jump. Switch to **Original** to see the coefficients and the formula behind the curves.
""",
    "graph_paths": """## Finding a short route through a network

Many problems reduce to moving through a network of connected points. A tourist map, a computer network and a social graph all have vertices and edges. The shortest path is the route with the fewest edges, or the smallest total weight.

![A graph with a highlighted shortest path from A to G](graph-paths.png)

Breadth-first search explores the graph in layers: first the neighbours of the start, then their neighbours, and so on. The first time a vertex is reached, the route to it has the fewest possible edges.

## Why the layers work

Every edge costs the same, so a route with one more edge can never beat a route with fewer. Switch to **Original** for the queue algorithm and its complexity.
""",
    "numerical_integration": """## Approximating an area with rectangles

An integral measures the area under a curve. A computer rarely has a formula for that area, so it chops the horizontal range into pieces and adds simple shapes.

![Rectangles approximating the area under a smooth curve](numerical-integration.png)

The midpoint rule uses one rectangle per slice. More rectangles make the staircase thinner and the total error smaller. For smooth curves the error typically shrinks like the square of the step size.

## A practical check

Integrate the same function twice with a different number of slices. If the answers agree to the precision you need, the approximation is ready. Switch to **Original** for the rule and a Python example.
""",
    "gradient_descent": """## Walking downhill in small steps

Gradient descent minimizes a function by repeatedly moving opposite its gradient. The gradient points uphill, so the negative gradient points toward lower values.

![Contour lines of a quadratic with a gradient descent path](gradient-descent.png)

With a well-chosen step size the path approaches the minimum. If the landscape is much steeper in one direction than another, the path can zig-zag and the choice of step size becomes delicate.

## The key trade-off

Too small a step wastes time; too large a step can overshoot the minimum. Switch to **Original** for the update rule and a small example.
""",
}

ORIGINALS = {
    "random_walk": """## Model

Let $S_n$ be the position after $n$ steps with $S_0=0$ and $S_{n+1}=S_n+X_{n+1}$, where each $X_i$ is $+1$ or $-1$ with probability $1/2$. Then

$$
\\mathbb{E}[S_n]=0,\\qquad \\mathbb{E}[S_n^2]=n.
$$

![Random walks used to estimate the spread](random-walk.png)

## Reproduce it

```python
import random

random.seed(7)
position = 0
for _ in range(10000):
    position += random.choice((-1, 1))
print(position)
```

The central limit theorem says $S_n/\\sqrt{n}$ approaches a standard normal distribution.
""",
    "fourier_series": """## Coefficients

For the $2\\pi$-periodic square wave with values $+1$ on $(0,\\pi)$ and $-1$ on $(\\pi,2\\pi)$, the Fourier coefficients are

$$
b_n=\\frac{2}{\\pi}\\int_0^{\\pi}\\sin(nx)\\,dx=\\frac{2}{\\pi}\\frac{1-(-1)^n}{n}.
$$

![Partial sums converging to the square wave](fourier-series.png)

Only odd $n$ contribute. The partial sum is

$$
f_N(x)=\\frac{4}{\\pi}\\sum_{k=1}^{N}\\frac{\\sin((2k-1)x)}{2k-1}.
$$

## Reproduce it

```python
import math

def partial_sum(x, terms):
    return (4 / math.pi) * sum(
        math.sin((2 * k - 1) * x) / (2 * k - 1) for k in range(1, terms + 1)
    )
```

The $L^2$ error decreases as $N$ grows; the pointwise overshoot near the jump does not disappear.
""",
    "graph_paths": """## Breadth-first search

Given an unweighted graph $G=(V,E)$ and a start vertex $s$, breadth-first search assigns each reachable vertex its minimum edge distance. A FIFO queue processes vertices in nondecreasing distance order.

![A graph with the shortest path highlighted](graph-paths.png)

```
queue = [s]
dist[s] = 0
while queue:
    u = queue.pop(0)
    for v in neighbours(u):
        if v not in dist:
            dist[v] = dist[u] + 1
            parent[v] = u
            queue.append(v)
```

Follow `parent` links from the target back to $s$ to recover the path.

## Reproduce it

```python
from collections import deque

def bfs(graph, start):
    dist = {start: 0}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        for neighbour in graph[node]:
            if neighbour not in dist:
                dist[neighbour] = dist[node] + 1
                queue.append(neighbour)
    return dist
```

Each vertex and edge is examined once, so the running time is $O(|V|+|E|)$.
""",
    "numerical_integration": """## Midpoint rule

Partition $[a,b]$ into $n$ equal slices of width $h=(b-a)/n$. The midpoint rule approximates

$$
\\int_a^b f(x)\\,dx \\approx h\\sum_{i=0}^{n-1} f\\!\\left(a+\\left(i+\\tfrac12\\right)h\\right).
$$

![Midpoint rectangles under a smooth curve](numerical-integration.png)

For a function with two continuous derivatives the error is

$$
\\left|\\int_a^b f(x)\\,dx - M_n\\right| \\le \\frac{(b-a)^3}{24n^2}\\max_{x\\in[a,b]}|f''(x)|.
$$

## Reproduce it

```python
import math

def midpoint(f, a, b, n):
    h = (b - a) / n
    return h * sum(f(a + (i + 0.5) * h) for i in range(n))

print(midpoint(math.sin, 0, math.pi, 100))
```

Double the number of slices and the error usually drops by a factor of four.
""",
    "gradient_descent": """## Update rule

Minimize $f(w)$ by starting at $w_0$ and repeating

$$
w_{k+1}=w_k-\\eta\\nabla f(w_k).
$$

For the quadratic $f(w)=w^\\top A w/2$ the update is $w_{k+1}=(I-\\eta A)w_k$. Convergence requires $0<\\eta<2/\\lambda_{\\max}(A)$, and the rate is governed by the ratio $\\lambda_{\\max}/\\lambda_{\\min}$.

![Contours and a zig-zagging descent path](gradient-descent.png)

## Reproduce it

```python
def gradient_descent(grad, start, step, steps):
    point = list(start)
    for _ in range(steps):
        direction = grad(point)
        point = [p - step * g for p, g in zip(point, direction)]
    return point
```

When the landscape is badly conditioned, the path oscillates across the narrow direction while making slow progress along the flat one.
""",
}

PROJECTS = [
    {
        "key": "random_walk",
        "author": "demo_mira",
        "title": "Where does a random walk end up?",
        "summary": "Follow a coin-flipping walker from zero to a predictable spread, one step at a time.",
        "tags": ["probability", "simulation", "python"],
        "figure": "random-walk.png",
        "draw": draw_random_walk,
        "cover_alt": "Several random walk paths spreading away from the origin",
        "banner_alt": "A family of random walk paths on a time-position grid",
        "assisted": False,
    },
    {
        "key": "fourier_series",
        "author": "demo_lin",
        "title": "How does a Fourier series rebuild a square wave?",
        "summary": "Watch smooth sine curves sharpen into a square wave and see where the overshoot comes from.",
        "tags": ["fourier", "analysis", "python"],
        "figure": "fourier-series.png",
        "draw": draw_fourier_series,
        "cover_alt": "Partial sums approaching a square wave",
        "banner_alt": "Sine partial sums for a square wave on fixed axes",
        "assisted": True,
    },
    {
        "key": "graph_paths",
        "author": "demo_noor",
        "title": "What is the shortest path in a graph?",
        "summary": "Use layer-by-layer search to find a shortest route and see why the queue guarantees it.",
        "tags": ["graphs", "algorithms", "python"],
        "figure": "graph-paths.png",
        "draw": draw_graph_paths,
        "cover_alt": "A graph with a shortest path highlighted from A to G",
        "banner_alt": "A network diagram with one teal path highlighted",
        "assisted": False,
    },
    {
        "key": "numerical_integration",
        "author": "demo_theo",
        "title": "How accurate is numerical integration?",
        "summary": "Approximate the area under a curve with midpoint rectangles and estimate the error.",
        "tags": ["calculus", "numerical-methods", "python"],
        "figure": "numerical-integration.png",
        "draw": draw_integration,
        "cover_alt": "Midpoint rectangles under a smooth curve",
        "banner_alt": "A curved function with midpoint rectangles beneath it",
        "assisted": False,
    },
    {
        "key": "gradient_descent",
        "author": "demo_kai",
        "title": "Why does gradient descent zig-zag?",
        "summary": "See how curvature shapes the descent path and why step size controls convergence.",
        "tags": ["optimization", "calculus", "python"],
        "figure": "gradient-descent.png",
        "draw": draw_gradient_descent,
        "cover_alt": "Contour lines of a quadratic with a zig-zagging descent path",
        "banner_alt": "Elliptical contours and an orange gradient descent path",
        "assisted": True,
    },
]

HEAT = {
    "author": "demo_ada",
    "title": "Why does a heated rod cool down?",
    "summary": "Follow a cooling rod from a familiar observation to an exact solution of the one-dimensional heat equation.",
    "tags": ["pde", "python", "heat-transfer"],
    "cover_alt": "Temperature profiles flattening over time",
    "banner_alt": "A family of decaying sine curves on a fixed interval",
    "assisted": True,
}


class Command(BaseCommand):
    help = "Seed six published demo projects using local fixtures and generated diagrams."

    def handle(self, *args, **options):
        if not settings.DEBUG or not settings.DEMO_ENABLED:
            raise CommandError(
                "Demo data is disabled. Set DEBUG=True and DEMO_ENABLED=True for local development only."
            )

        created = 0
        for spec in PROJECTS:
            created += self._seed_generated(spec)
        created += self._seed_heat()
        self._ensure_heat_latest()
        total = Project.objects.count()
        self.stdout.write(
            self.style.SUCCESS(
                f"Demo seed complete: created {created} project(s); {total} project(s) now exist."
            )
        )

    def _author(self, handle: str) -> User:
        user = User.objects.filter(username=handle).first()
        if user is not None:
            if user.has_usable_password():
                raise CommandError(
                    f"The demo handle '{handle}' belongs to a real account. Refusing to seed projects for it."
                )
            return user
        return User.objects.create_user(username=handle, password=None)

    def _exists(self, user, title) -> bool:
        return Edition.objects.filter(project__owner=user, title=title).exists()

    def _seed_generated(self, spec) -> int:
        user = self._author(spec["author"])
        if self._exists(user, spec["title"]):
            return 0
        image_bytes = spec["draw"]()
        explanation = EXPLANATIONS[spec["key"]]
        original = ORIGINALS[spec["key"]]
        figure_name = spec["figure"]
        analysis = analyze_markdown(explanation, {figure_name})
        if analysis.errors:
            raise CommandError(f"Seed explanation for {spec['key']} is invalid: {analysis.errors}")
        analysis = analyze_markdown(original, {figure_name})
        if analysis.errors:
            raise CommandError(f"Seed original for {spec['key']} is invalid: {analysis.errors}")
        cover_norm = normalize_image(image_bytes, "cover.png", "cover")
        banner_norm = normalize_image(image_bytes, "banner.png", "banner")
        figure_norm = normalize_image(image_bytes, figure_name, "figure")
        bundle = PreparedBundle(
            title=spec["title"],
            summary=spec["summary"],
            tags=spec["tags"],
            github_url=None,
            explanation_assisted=spec["assisted"],
            explanation=explanation,
            original=original,
            cover=ImagePlan(
                kind="cover",
                name="cover",
                alt=spec["cover_alt"],
                width=cover_norm.width,
                height=cover_norm.height,
                byte_size=cover_norm.byte_size,
                data=cover_norm.data,
            ),
            banner=ImagePlan(
                kind="banner",
                name="banner",
                alt=spec["banner_alt"],
                width=banner_norm.width,
                height=banner_norm.height,
                byte_size=banner_norm.byte_size,
                data=banner_norm.data,
            ),
            figures=[
                ImagePlan(
                    kind="figure",
                    name=figure_name,
                    alt="",
                    width=figure_norm.width,
                    height=figure_norm.height,
                    byte_size=figure_norm.byte_size,
                    data=figure_norm.data,
                )
            ],
        )
        project = create_project_from_bundle(user, bundle)
        publish_project(user, project.id, project.version)
        return 1

    def _seed_heat(self) -> int:
        user = self._author(HEAT["author"])
        if self._exists(user, HEAT["title"]):
            return 0
        if not FIXTURE_DIR.is_dir():
            raise CommandError(f"Missing heat fixture directory: {FIXTURE_DIR}")
        explanation = (FIXTURE_DIR / "mkd1.md").read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        original = (FIXTURE_DIR / "mkd2.md").read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        figure_name = "profiles.png"
        for field_name, text in (("explanation", explanation), ("original", original)):
            analysis = analyze_markdown(text, {figure_name})
            if analysis.errors:
                raise CommandError(f"Heat fixture {field_name} is invalid: {analysis.errors}")
        cover_norm = normalize_image((FIXTURE_DIR / "back1.png").read_bytes(), "back1.png", "cover")
        banner_norm = normalize_image((FIXTURE_DIR / "back2.png").read_bytes(), "back2.png", "banner")
        figure_norm = normalize_image((FIXTURE_DIR / "profiles.png").read_bytes(), figure_name, "figure")
        bundle = PreparedBundle(
            title=HEAT["title"],
            summary=HEAT["summary"],
            tags=HEAT["tags"],
            github_url=None,
            explanation_assisted=HEAT["assisted"],
            explanation=explanation,
            original=original,
            cover=ImagePlan(
                kind="cover",
                name="cover",
                alt=HEAT["cover_alt"],
                width=cover_norm.width,
                height=cover_norm.height,
                byte_size=cover_norm.byte_size,
                data=cover_norm.data,
            ),
            banner=ImagePlan(
                kind="banner",
                name="banner",
                alt=HEAT["banner_alt"],
                width=banner_norm.width,
                height=banner_norm.height,
                byte_size=banner_norm.byte_size,
                data=banner_norm.data,
            ),
            figures=[
                ImagePlan(
                    kind="figure",
                    name=figure_name,
                    alt="",
                    width=figure_norm.width,
                    height=figure_norm.height,
                    byte_size=figure_norm.byte_size,
                    data=figure_norm.data,
                )
            ],
        )
        project = create_project_from_bundle(user, bundle)
        publish_project(user, project.id, project.version)
        return 1

    def _ensure_heat_latest(self):
        heat_project = (
            Project.objects.filter(owner__username=HEAT["author"], editions__title=HEAT["title"])
            .distinct()
            .first()
        )
        if heat_project is None:
            return
        other_dates = list(
            Project.objects.exclude(id=heat_project.id)
            .exclude(first_published_at__isnull=True)
            .values_list("first_published_at", flat=True)
        )
        if not other_dates:
            return
        latest_other = max(other_dates)
        if heat_project.first_published_at is None or heat_project.first_published_at <= latest_other:
            with transaction.atomic():
                heat_project = Project.objects.select_for_update().get(id=heat_project.id)
                heat_project.first_published_at = latest_other + timedelta(seconds=1)
                heat_project.last_published_at = max(
                    heat_project.last_published_at or latest_other,
                    heat_project.first_published_at,
                )
                heat_project.save(update_fields=["first_published_at", "last_published_at"])
