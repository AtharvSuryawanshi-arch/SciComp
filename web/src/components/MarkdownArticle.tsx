import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CodeBlock } from "./CodeBlock";
import {
  remarkHeadingIds,
  remarkSafeMath,
  slugifyHeading,
} from "../lib/markdown";
import styles from "./MarkdownArticle.module.css";

export interface RenderAsset {
  url: string;
  width?: number;
  height?: number;
  alt?: string;
}

function hastText(node: any): string {
  if (!node) {
    return "";
  }
  if (typeof node.value === "string") {
    return node.value;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(hastText).join("");
  }
  return "";
}

function languageFromNode(node: any): string | undefined {
  const codeNode = node?.children?.find((child: any) => child.tagName === "code") ?? node?.children?.[0];
  const className = codeNode?.properties?.className;
  const classes = Array.isArray(className) ? className : typeof className === "string" ? className.split(" ") : [];
  const languageClass = classes.find((name: string) => name.startsWith("language-"));
  return languageClass ? languageClass.slice("language-".length) : undefined;
}

const katexOptions = {
  throwOnError: false,
  strict: "ignore" as const,
  trust: false,
  maxExpand: 1000,
  maxSize: 50,
};

export function MarkdownArticle({
  markdown,
  prefix,
  assets,
  headingIds,
}: {
  markdown: string;
  prefix: string;
  assets: Map<string, RenderAsset>;
  headingIds: Map<string, string>;
}) {
  return (
    <div className={styles.article}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath, remarkSafeMath, () => remarkHeadingIds(prefix)]}
        rehypePlugins={[[rehypeKatex, katexOptions]]}
        components={{
          a: ({ href, children }) => {
            const value = href ?? "";
            if (value.startsWith("#")) {
              const fragment = value.slice(1);
              let target = headingIds.get(fragment);
              if (!target) {
                target = headingIds.get(slugifyHeading(decodeURIComponent(fragment)));
              }
              if (!target) {
                return <span className={styles.blockedLink}>{children}</span>;
              }
              return (
                <a href={`#${target}`} className={styles.articleLink}>
                  {children}
                </a>
              );
            }
            if (value.startsWith("https://")) {
              return (
                <a
                  href={value}
                  className={styles.articleLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {children}
                </a>
              );
            }
            return (
              <span
                className={styles.blockedLink}
                title="Only HTTPS links and local heading fragments are allowed."
              >
                {children}
              </span>
            );
          },
          img: ({ src, alt }) => {
            const name = typeof src === "string" ? src : "";
            const asset = assets.get(name);
            if (!asset) {
              return (
                <span className={styles.missingImage} role="note">
                  Image unavailable: {name || "unknown figure"}
                </span>
              );
            }
            return (
              <span className={styles.figure}>
                <img
                  src={asset.url}
                  alt={alt || asset.alt || ""}
                  width={asset.width}
                  height={asset.height}
                  loading="lazy"
                  decoding="async"
                />
              </span>
            );
          },
          pre: ({ node }) => {
            const codeNode = node?.children?.find((child: any) => child.tagName === "code") ?? node?.children?.[0];
            return (
              <CodeBlock
                code={hastText(codeNode).replace(/\n$/, "")}
                language={languageFromNode(node)}
              />
            );
          },
          code: ({ children }) => <code className={styles.inlineCode}>{children}</code>,
          table: ({ children }) => (
            <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
