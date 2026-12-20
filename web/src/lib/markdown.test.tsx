import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownArticle } from "../components/MarkdownArticle";
import { resolveLanguage } from "../components/CodeBlock";
import { analyzeMarkdown, extractHeadings } from "./markdown";
import sharedCases from "../../../shared/fixtures/markdown-cases.json";
import { ThemeProvider } from "../theme/ThemeContext";

interface Case {
  name: string;
  markdown: string;
  available: string[];
  used: string[];
  hasError: boolean;
}

const cases = sharedCases as Case[];

describe("cross-parser Markdown fixtures", () => {
  it.each(cases)("$name", (fixture) => {
    const analysis = analyzeMarkdown(fixture.markdown, new Set(fixture.available));
    expect([...analysis.used].sort()).toEqual([...fixture.used].sort());
    expect(analysis.errors.length > 0).toBe(fixture.hasError);
  });
});

describe("heading extraction", () => {
  it("creates unique prefixed H2/H3 ids", () => {
    const headings = extractHeadings(
      "## Same\n\n### Same\n\n## Other\n\n# Ignored\n",
      "explanation",
    );
    expect(headings).toEqual([
      { depth: 2, text: "Same", id: "explanation-same" },
      { depth: 3, text: "Same", id: "explanation-same-2" },
      { depth: 2, text: "Other", id: "explanation-other" },
    ]);
  });
});

describe("Markdown renderer", () => {
  it("renders KaTeX with prefixed heading ids and safe figures", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={"## Model\n\n$u_t=u_{xx}$\n\n![A plot](profiles.png)\n"}
        prefix="explanation"
        assets={new Map([["profiles.png", { url: "/api/v1/assets/abc/", width: 1200, height: 800 }]])}
        headingIds={new Map()}
      />,
    );
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.querySelector("h2")?.id).toBe("explanation-model");
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("/api/v1/assets/abc/");
    expect(image?.getAttribute("alt")).toBe("A plot");
    expect(image?.getAttribute("width")).toBe("1200");
  });

  it("shows malformed TeX as escaped source without crashing", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={"A broken equation $\\frac{1}{$ follows.\n\n$$\n\\begin{matrix}\n$$"}
        prefix="original"
        assets={new Map()}
        headingIds={new Map()}
      />,
    );
    const errors = container.querySelectorAll(".math-error");
    expect(errors.length).toBeGreaterThan(0);
    expect(container.textContent).toContain("Math could not be rendered");
    expect(container.textContent).toContain("\\frac{1}{");
  });

  it("never emits a remote request for an unresolved figure", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={"![Remote](https://example.org/plot.png)\n"}
        prefix="explanation"
        assets={new Map()}
        headingIds={new Map()}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Image unavailable: https://example.org/plot.png");
  });

  it("drops raw HTML and scripts", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={"Text <script>window.pwned = true</script>\n\n<img src=\"x.png\">\n"}
        prefix="explanation"
        assets={new Map()}
        headingIds={new Map()}
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("restricts links to HTTPS and local headings", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={
          "[external](https://example.org/docs)\n\n[local](#model)\n\n[bad](javascript:alert(1))\n"
        }
        prefix="explanation"
        assets={new Map()}
        headingIds={new Map([["model", "explanation-model"]])}
      />,
    );
    const links = Array.from(container.querySelectorAll("a"));
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("https://example.org/docs");
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[1].getAttribute("href")).toBe("#explanation-model");
    expect(container.textContent).toContain("bad");
  });

  it("labels known and unknown code languages", () => {
    expect(resolveLanguage("py")).toEqual({ id: "python", label: "Python" });
    expect(resolveLanguage("c++")).toEqual({ id: "cpp", label: "C++" });
    expect(resolveLanguage("brainfuck")).toEqual({ id: null, label: "Plain text" });
    expect(resolveLanguage(undefined)).toEqual({ id: null, label: "Plain text" });

    const { container } = render(
      <MarkdownArticle
        markdown={"```python\nprint(1)\n```\n\n```brainfuck\n+++\n```\n"}
        prefix="original"
        assets={new Map()}
        headingIds={new Map()}
      />,
      { wrapper: ThemeProvider },
    );
    expect(container.textContent).toContain("Python");
    expect(container.textContent).toContain("Plain text");
    expect(container.textContent).toContain("print(1)");
    expect(screen.getAllByRole("button", { name: "Copy code" })).toHaveLength(2);
  });

  it("renders tables inside a scrollable container", () => {
    const { container } = render(
      <MarkdownArticle
        markdown={"| a | b |\n| - | - |\n| 1 | 2 |\n"}
        prefix="explanation"
        assets={new Map()}
        headingIds={new Map()}
      />,
    );
    const wrapper = container.querySelector("table")?.parentElement;
    expect(wrapper?.getAttribute("role")).toBe("region");
    expect(wrapper?.getAttribute("tabindex")).toBe("0");
  });
});
