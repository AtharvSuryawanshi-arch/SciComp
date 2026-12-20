import { useEffect } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../api/client";
import { ErrorState } from "../components/ErrorState";
import { ReaderContent } from "../components/ReaderContent";
import type { ReaderView } from "../components/ReaderContent";
import { siteConfig } from "../config";
import { useDocumentTitle } from "../hooks/useDocument";
import styles from "./ProjectPage.module.css";

export function ProjectPage() {
  const { slug = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const rawView = searchParams.get("view");
  const view: ReaderView = rawView === "original" ? "original" : "explanation";
  const query = useQuery({
    queryKey: ["project", slug],
    queryFn: ({ signal }) => api.getProject(slug, signal),
    retry: 1,
  });

  useDocumentTitle(
    query.data
      ? `${query.data.title} — ${view === "original" ? "Original" : "Explanation"} · ${siteConfig.name}`
      : `Project · ${siteConfig.name}`,
  );

  useEffect(() => {
    if (rawView && rawView !== "explanation" && rawView !== "original") {
      const next = new URLSearchParams(searchParams);
      next.delete("view");
      navigate(
        {
          pathname: `/p/${slug}`,
          search: next.toString() ? `?${next.toString()}` : "",
        },
        { replace: true },
      );
    }
  }, [rawView, searchParams, slug, navigate]);

  const changeView = (nextView: ReaderView) => {
    const next = new URLSearchParams(searchParams);
    if (nextView === "original") {
      next.set("view", "original");
    } else {
      next.delete("view");
    }
    navigate({
      pathname: `/p/${slug}`,
      search: next.toString() ? `?${next.toString()}` : "",
    });
  };

  if (query.isLoading) {
    return (
      <div className={styles.skeleton} aria-busy="true" aria-label="Loading project">
        <div className={styles.skeletonBanner} />
        <div className={styles.skeletonLine} />
        <div className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} />
      </div>
    );
  }

  if (query.isError) {
    const isMissing = query.error instanceof ApiError && query.error.status === 404;
    if (isMissing) {
      return (
        <div className={styles.missing} role="alert">
          <h1 className={styles.missingTitle}>Project not found</h1>
          <p className={styles.missingText}>
            This project does not exist, was removed, or is not published. A previously copied image
            or article link stops serving when its project is removed.
          </p>
          <Link className={styles.backLink} to="/">
            ← Recent projects
          </Link>
        </div>
      );
    }
    return (
      <div>
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
        <p>
          <Link className={styles.backLink} to="/">
            ← Recent projects
          </Link>
        </p>
      </div>
    );
  }

  if (!query.data) {
    return null;
  }

  return (
    <ReaderContent
      data={query.data}
      view={view}
      onViewChange={changeView}
    />
  );
}

