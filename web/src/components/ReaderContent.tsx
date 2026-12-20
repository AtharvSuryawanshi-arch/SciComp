import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { AssetDescriptor } from "../api/types";
import { copyText } from "../lib/clipboard";
import { formatDate } from "../lib/format";
import { extractHeadings, slugifyHeading } from "../lib/markdown";
import { MarkdownArticle } from "./MarkdownArticle";
import styles from "./ReaderContent.module.css";

export type ReaderView = "explanation" | "original";

export interface ReaderData {
  slug?: string;
  title: string;
  summary: string;
  tags: string[];
  author: string;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  githubUrl: string | null;
  explanationAssisted: boolean;
  explanation: string;
  original: string;
  cover: AssetDescriptor | null;
  banner: AssetDescriptor | null;
  figures: AssetDescriptor[];
}

export function ReaderContent({
  data,
  view,
  onViewChange,
  preview = false,
}: {
  data: ReaderData;
  view: ReaderView;
  onViewChange?: (view: ReaderView) => void;
  preview?: boolean;
}) {
  const markdown = view === "original" ? data.original : data.explanation;
  const prefix = view;
  const headings = useMemo(() => extractHeadings(markdown, prefix), [markdown, prefix]);
  const headingIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of headings) {
      const base = slugifyHeading(row.text);
      if (!map.has(base)) {
        map.set(base, row.id);
      }
      map.set(row.id, row.id);
    }
    return map;
  }, [headings]);
  const assets = useMemo(() => {
    const map = new Map<string, { url: string; width?: number; height?: number; alt?: string }>();
    for (const figure of data.figures) {
      map.set(figure.name, {
        url: figure.url,
        width: figure.width,
        height: figure.height,
        alt: figure.alt,
      });
    }
    return map;
  }, [data.figures]);

  const articleStart = useRef<HTMLDivElement>(null);
  const previousView = useRef(view);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [fallbackUrl, setFallbackUrl] = useState("");

  useEffect(() => {
    if (previousView.current !== view) {
      previousView.current = view;
      const element = articleStart.current;
      if (element) {
        const top = element.getBoundingClientRect().top + window.scrollY - 78;
        window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
      }
    }
  }, [view]);

  useEffect(() => {
    if (preview) {
      return;
    }
    const hash = window.location.hash;
    if (!hash) {
      return;
    }
    const id = decodeURIComponent(hash.slice(1));
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [preview, view, markdown]);

  const showRevised =
    data.lastPublishedAt &&
    data.firstPublishedAt &&
    data.lastPublishedAt !== data.firstPublishedAt;

  const toc = (
    <ol className={styles.tocList}>
      {headings.map((heading) => (
        <li
          key={heading.id}
          className={`${styles.tocItem} ${heading.depth === 3 ? styles.tocDepth3 : ""}`}
        >
          <a className={styles.tocLink} href={`#${heading.id}`}>
            {heading.text}
          </a>
        </li>
      ))}
    </ol>
  );

  return (
    <div className={styles.reader}>
      {preview ? (
        <div className={styles.previewNotice} role="status">
          Private preview — only you can see this. Nothing is published until you press Publish.
        </div>
      ) : (
        <Link className={styles.backLink} to="/">
          ← Recent projects
        </Link>
      )}

      {data.banner ? (
        <div className={styles.banner}>
          <img
            src={data.banner.url}
            alt={data.banner.alt}
            width={data.banner.width}
            height={data.banner.height}
            decoding="async"
          />
        </div>
      ) : (
        <div className={`${styles.banner} ${styles.bannerPlaceholder}`}>Banner image not selected</div>
      )}

      <header className={styles.header}>
        <h1 className={styles.title}>{data.title || "Untitled project"}</h1>
        <div className={styles.bylineRow}>
          <span>
            By <span className={styles.author}>{data.author}</span>
          </span>
          {data.firstPublishedAt ? (
            <span>
              Published <time dateTime={data.firstPublishedAt}>{formatDate(data.firstPublishedAt)}</time>
            </span>
          ) : (
            <span>Not published yet</span>
          )}
          {showRevised ? (
            <span>
              Revised <time dateTime={data.lastPublishedAt ?? undefined}>{formatDate(data.lastPublishedAt)}</time>
            </span>
          ) : null}
          {data.explanationAssisted ? (
            <span className={styles.assisted}>AI-assisted explanation</span>
          ) : null}
          {data.githubUrl ? (
            <a
              className={styles.githubLink}
              href={data.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub repository ↗
            </a>
          ) : null}
        </div>
        {!preview ? (
          <div className={styles.copyRow}>
            <button
              type="button"
              className={styles.copyButton}
              onClick={async () => {
                const url = window.location.href;
                const ok = await copyText(url);
                if (ok) {
                  setCopyState("copied");
                  setFallbackUrl("");
                } else {
                  setCopyState("failed");
                  setFallbackUrl(url);
                }
                window.setTimeout(() => {
                  setCopyState("idle");
                }, 2200);
              }}
            >
              Copy link
            </button>
            <span className={styles.copyStatus} role="status">
              {copyState === "copied" ? "Link copied to the clipboard." : null}
              {copyState === "failed" ? "Copy failed. Select the link below to copy it manually." : null}
            </span>
            {fallbackUrl ? (
              <input
                className={styles.copyFallback}
                readOnly
                value={fallbackUrl}
                aria-label="Copy this link manually"
                onFocus={(event) => event.currentTarget.select()}
                onClick={(event) => event.currentTarget.select()}
              />
            ) : null}
          </div>
        ) : null}
      </header>

      <div className={styles.switchWrap}>
        <div className={styles.switch} role="group" aria-label="Document view">
          {(["explanation", "original"] as const).map((option) => {
            const active = view === option;
            return (
              <button
                key={option}
                type="button"
                className={`${styles.switchButton} ${active ? styles.switchButtonActive : ""}`}
                aria-pressed={active}
                onClick={() => {
                  if (!active) {
                    onViewChange?.(option);
                  }
                }}
              >
                <span
                  className={`${styles.switchMarker} ${active ? styles.switchMarkerActive : ""}`}
                  aria-hidden="true"
                />
                {option === "explanation" ? "Explanation" : "Original"}
              </button>
            );
          })}
        </div>
      </div>

      {headings.length > 0 ? (
        <details className={styles.tocMobile}>
          <summary>Contents</summary>
          {toc}
        </details>
      ) : null}

      <div className={styles.layout}>
        <div className={styles.articleColumn}>
          <div ref={articleStart} className={styles.articleStart} />
          <MarkdownArticle
            key={`${view}-${prefix}`}
            markdown={markdown}
            prefix={prefix}
            assets={assets}
            headingIds={headingIds}
          />
        </div>
        {headings.length > 0 ? (
          <aside className={styles.tocDesktop} aria-label="Contents">
            <p className={styles.tocTitle}>Contents</p>
            {toc}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

