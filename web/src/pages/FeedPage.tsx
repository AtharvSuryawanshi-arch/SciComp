import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { ErrorState } from "../components/ErrorState";
import { Pagination } from "../components/Pagination";
import { ProjectCard } from "../components/ProjectCard";
import { siteConfig } from "../config";
import { useDocumentTitle } from "../hooks/useDocument";
import { resultCount } from "../lib/format";
import styles from "./FeedPage.module.css";

const PAGE_SIZE = 12;

function SkeletonGrid() {
  return (
    <div className={styles.grid} aria-hidden="true">
      {Array.from({ length: 6 }).map((_, index) => (
        <div className={styles.skeletonCard} key={index}>
          <div className={styles.skeletonCover} />
          <div className={styles.skeletonBody}>
            <div className={styles.skeletonLine} />
            <div className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function FeedPage() {
  useDocumentTitle(`Recent projects · ${siteConfig.name}`);
  const [searchParams, setSearchParams] = useSearchParams();
  const q = (searchParams.get("q") ?? "").trim();
  const tag = searchParams.get("tag") ?? "";
  const sort = searchParams.get("sort") === "oldest" ? "oldest" : "newest";
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const [searchText, setSearchText] = useState(q);
  const searchRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSearchText(q);
  }, [q]);

  const updateParams = useCallback(
    (
      changes: Record<string, string | null>,
      options: { resetPage?: boolean; replace?: boolean } = {},
    ) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === "") {
              next.delete(key);
            } else {
              next.set(key, value);
            }
          }
          if (options.resetPage) {
            next.delete("page");
          }
          return next;
        },
        { replace: options.replace ?? false },
      );
    },
    [setSearchParams],
  );

  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === q) {
      return;
    }
    const timer = window.setTimeout(() => {
      updateParams({ q: trimmed || null }, { resetPage: true, replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchText, q, updateParams]);

  const commitSearch = useCallback(() => {
    updateParams({ q: searchText.trim() || null }, { resetPage: true, replace: true });
  }, [searchText, updateParams]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const tagsQuery = useQuery({
    queryKey: ["tags"],
    queryFn: ({ signal }) => api.getTags(signal),
    staleTime: 30_000,
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", { q, tag, sort, page }],
    queryFn: ({ signal }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const onAbort = () => controller.abort();
      signal.addEventListener("abort", onAbort);
      return api
        .getProjects({ q, tag, sort, page }, controller.signal)
        .finally(() => signal.removeEventListener("abort", onAbort));
    },
    placeholderData: (previous) => previous,
    retry: 1,
  });

  const data = projectsQuery.data;
  const tags = useMemo(() => {
    const items = tagsQuery.data ?? [];
    if (tag && !items.some((item) => item.tag === tag)) {
      return [...items, { tag, count: 0 }].sort((a, b) => a.tag.localeCompare(b.tag));
    }
    return items;
  }, [tagsQuery.data, tag]);
  const filtersActive = Boolean(q || tag);
  const clearFilters = () => {
    setSearchText("");
    setSearchParams(new URLSearchParams(), { replace: false });
  };
  const totalPages = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;

  return (
    <div className={styles.page}>
      <div className={styles.headingRow}>
        <h1 className={styles.title}>Recent projects</h1>
        <p className={styles.count} aria-live="polite">
          {data ? resultCount(data.count) : projectsQuery.isLoading ? "Loading results…" : ""}
        </p>
      </div>

      <form
        className={styles.controls}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          commitSearch();
        }}
      >
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="project-search">
            Search
          </label>
          <div className={styles.searchWrap}>
            <input
              ref={searchRef}
              id="project-search"
              className={styles.search}
              type="search"
              value={searchText}
              maxLength={100}
              placeholder="Title, summary or author handle"
              autoComplete="off"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <kbd className={styles.searchHint} aria-hidden="true">
              /
            </kbd>
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="tag-filter">
            Tag
          </label>
          <select
            id="tag-filter"
            className={styles.select}
            value={tag}
            onChange={(event) => {
              updateParams({ tag: event.target.value || null }, { resetPage: true });
            }}
          >
            <option value="">All tags</option>
            {tags.map((item) => (
              <option key={item.tag} value={item.tag}>
                {item.tag} ({item.count})
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel} id="sort-label">
            Sort
          </span>
          <div className={styles.sortGroup} role="group" aria-labelledby="sort-label">
            {(["newest", "oldest"] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={`${styles.sortButton} ${sort === option ? styles.sortButtonActive : ""}`}
                aria-pressed={sort === option}
                onClick={() => {
                  updateParams(
                    { sort: option === "oldest" ? "oldest" : null },
                    { resetPage: true },
                  );
                }}
              >
                {option === "newest" ? "Newest" : "Oldest"}
              </button>
            ))}
          </div>
        </div>
      </form>

      <div ref={topRef} />
      {projectsQuery.isLoading && !data ? <SkeletonGrid /> : null}

      {projectsQuery.isError ? (
        <ErrorState error={projectsQuery.error} onRetry={() => projectsQuery.refetch()} />
      ) : null}

      {data && data.count === 0 ? (
        <div className={styles.state}>
          {filtersActive ? (
            <>
              <h2 className={styles.stateTitle}>No projects match these filters</h2>
              <p className={styles.stateText}>
                Try a broader search or clear the filters to see the whole archive.
              </p>
              <button type="button" className={styles.secondaryButton} onClick={clearFilters}>
                Clear filters
              </button>
            </>
          ) : (
            <>
              <h2 className={styles.stateTitle}>The archive is empty</h2>
              <p className={styles.stateText}>
                Publish the first project: a clear explanation, an original document and the figures
                that connect them.
              </p>
              <Link className={styles.primaryLink} to="/studio">
                Upload a project
              </Link>
            </>
          )}
        </div>
      ) : null}

      {data && data.count > 0 ? (
        <>
          <div
            className={styles.grid}
            aria-busy={projectsQuery.isFetching}
            aria-live="polite"
          >
            {data.results.map((project) => (
              <ProjectCard key={project.slug} project={project} />
            ))}
          </div>
          {projectsQuery.isFetching ? (
            <p className="sr-only" role="status">
              Updating results…
            </p>
          ) : null}
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            count={data.count}
            onPageChange={(nextPage) => {
              updateParams({ page: nextPage > 1 ? String(nextPage) : null });
              window.requestAnimationFrame(() => {
                topRef.current?.scrollIntoView({ behavior: "auto", block: "start" });
              });
            }}
          />
          {totalPages < page ? (
            <p className={styles.stateText}>This page is past the end of the archive.</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

