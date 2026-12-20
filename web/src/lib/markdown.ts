import katex from "katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { FIGURE_NAME_RE } from "./validation";

export interface MarkdownAnalysis {
  used: Set<string>;
  errors: string[];
}

function location(node: any): string {
  const line = node?.position?.start?.line;
  return line ? `at line ${line}` : "in the document";
}

export function analyzeMarkdown(markdown: string, available: Set<string>): MarkdownAnalysis {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
  const tree = processor.parse(markdown) as any;
  const used = new Set<string>();
  const errors: string[] = [];

  visit(tree, (node: any) => {
    if (node.type === "html") {
      errors.push(
        `Raw HTML is not allowed (${location(node)}). Use Markdown and inline figures instead.`,
      );
      return;
    }
    if (node.type === "imageReference") {
      errors.push(
        `Reference-style images are not allowed (${location(node)}). Use inline ![alt text](filename.png) syntax.`,
      );
      return;
    }
    if (node.type !== "image") {
      return;
    }
    if (node.title) {
      errors.push(
        `Image titles are not allowed (${location(node)}). Use meaningful alt text instead.`,
      );
    }
    const src = String(node.url ?? "").trim();
    const alt = String(node.alt ?? "").trim();
    if (!src) {
      errors.push(`Image is missing a filename (${location(node)}).`);
      return;
    }
    if (
      src.includes("://") ||
      src.startsWith("//") ||
      src.startsWith("/") ||
      src.startsWith("data:") ||
      src.includes("/") ||
      src.includes("\\") ||
      src.includes("%") ||
      src.includes("?") ||
      src.includes("#") ||
      src.includes(":")
    ) {
      errors.push(
        `Image source '${src}' is not a plain uploaded figure filename (${location(node)}). Remote, path and encoded references are not allowed.`,
      );
      return;
    }
    if (!FIGURE_NAME_RE.test(src)) {
      errors.push(
        `Image source '${src}' is not a valid figure filename (${location(node)}). Use lowercase letters, digits, underscores and hyphens with a .png, .jpg, .jpeg or .webp suffix.`,
      );
      return;
    }
    if (!alt) {
      errors.push(`Image '${src}' needs meaningful alt text (${location(node)}).`);
    } else if (alt === src) {
      errors.push(
        `Image '${src}' needs alt text that describes the figure, not just its filename (${location(node)}).`,
      );
    }
    if (!available.has(src)) {
      errors.push(
        `Missing figure '${src}' referenced ${location(node)}. Upload it as a figure or fix the filename.`,
      );
      return;
    }
    used.add(src);
  });

  return { used, errors };
}

export function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

function nodeText(node: any): string {
  if (!node) {
    return "";
  }
  if (typeof node.value === "string") {
    return node.value;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(nodeText).join("");
  }
  return "";
}

export interface HeadingRow {
  depth: 2 | 3;
  text: string;
  id: string;
}

export function extractHeadings(markdown: string, prefix: string): HeadingRow[] {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
  const tree = processor.parse(markdown) as any;
  const rows: HeadingRow[] = [];
  const counts = new Map<string, number>();
  visit(tree, "heading", (node: any) => {
    const depth = Number(node.depth);
    if (depth !== 2 && depth !== 3) {
      return;
    }
    const text = nodeText(node).trim();
    const base = slugifyHeading(text);
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    const suffix = count === 1 ? "" : `-${count}`;
    rows.push({ depth: depth as 2 | 3, text, id: `${prefix}-${base}${suffix}` });
  });
  return rows;
}

export function remarkHeadingIds(prefix: string) {
  return (tree: any) => {
    const counts = new Map<string, number>();
    visit(tree, "heading", (node: any) => {
      const text = nodeText(node).trim();
      const base = slugifyHeading(text);
      const count = (counts.get(base) ?? 0) + 1;
      counts.set(base, count);
      const suffix = count === 1 ? "" : `-${count}`;
      node.data = {
        ...(node.data ?? {}),
        hProperties: {
          ...((node.data && node.data.hProperties) ?? {}),
          id: `${prefix}-${base}${suffix}`,
        },
      };
    });
  };
}

export function remarkSafeMath() {
  return (tree: any) => {
    visit(tree, (node: any, index: number | undefined, parent: any) => {
      if (node.type !== "math" && node.type !== "inlineMath") {
        return;
      }
      const display = node.type === "math";
      const raw = String(node.value ?? "");
      try {
        katex.renderToString(raw, {
          displayMode: display,
          throwOnError: true,
          strict: "ignore",
          trust: false,
          maxExpand: 1000,
          maxSize: 50,
        });
      } catch {
        if (!parent || typeof index !== "number") {
          return;
        }
        const value = `Math could not be rendered: ${raw}`;
        if (display) {
          parent.children[index] = {
            type: "paragraph",
            data: {
              hName: "div",
              hProperties: { className: "math-error", role: "note" },
            },
            children: [{ type: "text", value }],
          };
        } else {
          parent.children[index] = {
            type: "emphasis",
            data: {
              hName: "span",
              hProperties: { className: "math-error", role: "note" },
            },
            children: [{ type: "text", value }],
          };
        }
      }
    });
  };
}

