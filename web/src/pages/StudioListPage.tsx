import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../api/client";
import type { OwnerProjectList } from "../api/types";
import { ErrorState } from "../components/ErrorState";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { StatusBadge } from "../components/StatusBadge";
import { useSessionQuery } from "../auth/hooks";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { formatBytes, formatDate } from "../lib/format";
import { invalidateArchiveQueries } from "../lib/invalidate";
import styles from "./StudioListPage.module.css";

export function StudioListPage() {
  useDocumentTitle(`Your projects · ${siteConfig.name}`);
  useNoIndex();
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const session = useSessionQuery();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [unpublishTarget, setUnpublishTarget] = useState<OwnerProjectList | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OwnerProjectList | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["my-projects", page],
    queryFn: ({ signal }) => api.getMyProjects(page, signal),
    retry: 1,
    placeholderData: (previous) => previous,
  });

  const unpublish = useMutation({
    mutationFn: (project: OwnerProjectList) => api.unpublishProject(project.id, project.version),
    onSuccess: () => {
      invalidateArchiveQueries(queryClient);
      setUnpublishTarget(null);
      setDialogError(null);
      setNotice("Project unpublished.");
    },
    onError: (error) => {
      setDialogError(
        error instanceof ApiError
          ? error.message
          : "The project could not be unpublished. Please try again.",
      );
      if (error instanceof ApiError && error.status === 412) {
        void query.refetch();
      }
    },
  });

  const remove = useMutation({
    mutationFn: (project: OwnerProjectList) =>
      api.deleteProject(
        project.id,
        project.version,
        confirmSlug,
        session.data?.user?.role === "admin" ? reason : undefined,
      ),
    onSuccess: () => {
      invalidateArchiveQueries(queryClient);
      setDeleteTarget(null);
      setDialogError(null);
      setConfirmSlug("");
      setReason("");
      setNotice("Project and all its images were permanently deleted.");
    },
    onError: (error) => {
      setDialogError(
        error instanceof ApiError
          ? error.message
          : "The project could not be deleted. Please try again.",
      );
      if (error instanceof ApiError && error.status === 412) {
        void query.refetch();
      }
    },
  });

  const closeUnpublish = () => {
    if (unpublish.isPending) {
      return;
    }
    setUnpublishTarget(null);
    setDialogError(null);
  };

  const closeDelete = () => {
    if (remove.isPending) {
      return;
    }
    setDeleteTarget(null);
    setDialogError(null);
    setConfirmSlug("");
    setReason("");
    setFieldError(null);
  };

  const data = query.data;
  const isAdmin = session.data?.user?.role === "admin";

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Your projects</h1>
          {data ? (
            <p className={styles.meta}>
              {data.count} {data.count === 1 ? "project" : "projects"} · Storage{" "}
              {formatBytes(data.usageBytes)} of 256 MiB
            </p>
          ) : null}
        </div>
        <Link className={styles.primaryLink} to="/studio/new">
          New project
        </Link>
      </div>

      {notice ? (
        <div className={styles.notice} role="status">
          {notice}
        </div>
      ) : null}

      {query.isLoading && !data ? (
        <p role="status" aria-busy="true">
          Loading your projects…
        </p>
      ) : null}

      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : null}

      {data && data.count === 0 ? (
        <div className={styles.empty}>
          <h2>No projects yet</h2>
          <p>
            Start with a complete bundle: two Markdown documents, a cover, a banner and any figures
            they reference. Your work stays private until you publish it.
          </p>
          <Link className={styles.primaryLink} to="/studio/new">
            New project
          </Link>
        </div>
      ) : null}

      {data && data.results.length > 0 ? (
        <>
          <ul className={styles.list}>
            {data.results.map((project) => (
              <li className={styles.item} key={project.id}>
                <div className={styles.itemMain}>
                  <h2 className={styles.itemTitle}>{project.title}</h2>
                  <div className={styles.itemMeta}>
                    <StatusBadge status={project.status} />
                    <span>v{project.version}</span>
                    <span>
                      Updated{" "}
                      <time dateTime={project.updatedAt}>{formatDate(project.updatedAt)}</time>
                    </span>
                  </div>
                </div>
                <div className={styles.actions}>
                  <Link className={styles.actionLink} to={`/studio/${project.id}`}>
                    Edit
                  </Link>
                  {project.status === "published" || project.status === "changes" ? (
                    <Link
                      className={styles.actionLink}
                      to={`/p/${project.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      View live ↗
                    </Link>
                  ) : null}
                  {project.status === "published" || project.status === "changes" ? (
                    <button
                      type="button"
                      className={styles.actionButton}
                      onClick={() => {
                        setNotice(null);
                        setDialogError(null);
                        setUnpublishTarget(project);
                      }}
                    >
                      Unpublish
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`${styles.actionButton} ${styles.danger}`}
                    onClick={() => {
                      setNotice(null);
                      setDialogError(null);
                      setConfirmSlug("");
                      setReason("");
                      setFieldError(null);
                      setDeleteTarget(project);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            count={data.count}
            label="Your projects pagination"
            onPageChange={(nextPage) => {
              setSearchParams(
                (previous) => {
                  const next = new URLSearchParams(previous);
                  if (nextPage > 1) {
                    next.set("page", String(nextPage));
                  } else {
                    next.delete("page");
                  }
                  return next;
                },
                { replace: false },
              );
            }}
          />
        </>
      ) : null}

      <Modal
        open={Boolean(unpublishTarget)}
        title="Unpublish this project?"
        onClose={closeUnpublish}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeUnpublish}
              disabled={unpublish.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.dangerButton}
              onClick={() => unpublishTarget && unpublish.mutate(unpublishTarget)}
              disabled={unpublish.isPending}
            >
              {unpublish.isPending ? "Unpublishing…" : "Unpublish"}
            </button>
          </>
        }
      >
        {dialogError ? (
          <div className={styles.dialogError} role="alert">
            {dialogError}
          </div>
        ) : null}
        {unpublishTarget?.status === "changes" ? (
          <p className={styles.dialogText}>
            This project has a newer draft. Unpublishing removes the published edition, and only the
            newer draft will remain. The saved draft is not deleted.
          </p>
        ) : (
          <p className={styles.dialogText}>
            The published edition will move back to a draft and disappear from the public archive.
            Readers who already opened or downloaded it may still have a copy.
          </p>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title="Delete this project permanently?"
        onClose={closeDelete}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeDelete}
              disabled={remove.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="delete-project-form"
              className={styles.dangerButton}
              disabled={remove.isPending}
            >
              {remove.isPending ? "Deleting…" : "Delete permanently"}
            </button>
          </>
        }
      >
        {dialogError ? (
          <div className={styles.dialogError} role="alert">
            {dialogError}
          </div>
        ) : null}
        {deleteTarget ? (
          <form
            id="delete-project-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmSlug !== deleteTarget.slug) {
                setFieldError("Type the exact project slug to confirm deletion.");
                return;
              }
              if (isAdmin && (reason.trim().length < 10 || reason.trim().length > 500)) {
                setFieldError("Administrator removals require a 10–500 character reason.");
                return;
              }
              setFieldError(null);
              remove.mutate(deleteTarget);
            }}
          >
            <p className={styles.dialogText}>
              This permanently deletes both editions, all normalized image bytes and every shared
              URL. It cannot be undone. The slug is <code>{deleteTarget.slug}</code>.
            </p>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="confirm-slug">
                Type the slug to confirm
              </label>
              <input
                id="confirm-slug"
                className={styles.input}
                value={confirmSlug}
                onChange={(event) => setConfirmSlug(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {isAdmin ? (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="delete-reason">
                  Reason (required for administrators, 10–500 characters)
                </label>
                <textarea
                  id="delete-reason"
                  className={styles.textarea}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
            ) : null}
            {fieldError ? (
              <p className={styles.error} role="alert">
                {fieldError}
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
