import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../api/client";
import type { AdminActivity, AdminProject, AdminUser } from "../api/types";
import { useSessionQuery } from "../auth/hooks";
import { ErrorState } from "../components/ErrorState";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { StatusBadge } from "../components/StatusBadge";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { formatDate } from "../lib/format";
import { invalidateArchiveQueries } from "../lib/invalidate";
import styles from "./AdminPage.module.css";

type AdminTab = "users" | "projects" | "activity";
const PAGE_SIZE = 25;
const TABS: { id: AdminTab; label: string }[] = [
  { id: "users", label: "Users" },
  { id: "projects", label: "Projects" },
  { id: "activity", label: "Activity" },
];

export function AdminPage() {
  useDocumentTitle(`Moderation · ${siteConfig.name}`);
  useNoIndex();
  const [searchParams, setSearchParams] = useSearchParams();
  const session = useSessionQuery();
  const queryClient = useQueryClient();
  const rawTab = searchParams.get("tab");
  const tab: AdminTab = rawTab === "projects" || rawTab === "activity" ? rawTab : "users";
  const q = (searchParams.get("q") ?? "").trim();
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const [searchText, setSearchText] = useState(q);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [userTarget, setUserTarget] = useState<AdminUser | null>(null);
  const [projectTarget, setProjectTarget] = useState<AdminProject | null>(null);
  const [confirmUsername, setConfirmUsername] = useState("");
  const [confirmSlug, setConfirmSlug] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    setSearchText(q);
  }, [q]);

  const updateParams = (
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
  };

  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === q) {
      return;
    }
    const timer = window.setTimeout(() => {
      updateParams({ q: trimmed || null }, { resetPage: true, replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
    // updateParams is recreated each render but only search q matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText, q]);

  const usersQuery = useQuery({
    queryKey: ["admin-users", { q, page }],
    queryFn: ({ signal }) => api.getAdminUsers(q, page, signal),
    enabled: tab === "users",
    retry: 1,
    placeholderData: (previous) => previous,
  });
  const projectsQuery = useQuery({
    queryKey: ["admin-projects", { q, page }],
    queryFn: ({ signal }) => api.getAdminProjects(q, page, signal),
    enabled: tab === "projects",
    retry: 1,
    placeholderData: (previous) => previous,
  });
  const activityQuery = useQuery({
    queryKey: ["admin-activity", { q, page }],
    queryFn: ({ signal }) => api.getAdminActivity(q, page, signal),
    enabled: tab === "activity",
    retry: 1,
    placeholderData: (previous) => previous,
  });
  const activeLoading =
    tab === "users"
      ? usersQuery.isLoading
      : tab === "projects"
        ? projectsQuery.isLoading
        : activityQuery.isLoading;
  const activeHasData =
    tab === "users"
      ? Boolean(usersQuery.data)
      : tab === "projects"
        ? Boolean(projectsQuery.data)
        : Boolean(activityQuery.data);
  const activeError =
    tab === "users"
      ? usersQuery.isError
        ? usersQuery.error
        : null
      : tab === "projects"
        ? projectsQuery.isError
          ? projectsQuery.error
          : null
        : activityQuery.isError
          ? activityQuery.error
          : null;
  const refetchActive = () => {
    if (tab === "users") void usersQuery.refetch();
    else if (tab === "projects") void projectsQuery.refetch();
    else void activityQuery.refetch();
  };

  const removeUser = useMutation({
    mutationFn: (user: AdminUser) =>
      api.deleteAdminUser(user.id, {
        confirmUsername,
        expectedProjectCount: user.projectCount,
        reason,
      }),
    onSuccess: () => {
      invalidateArchiveQueries(queryClient);
      setUserTarget(null);
      setDialogError(null);
      setConfirmUsername("");
      setReason("");
      setNotice("Account removed and handle reserved.");
    },
    onError: (error) => {
      setDialogError(
        error instanceof ApiError ? error.message : "The account could not be removed.",
      );
      if (error instanceof ApiError && error.status === 409) {
        void usersQuery.refetch();
      }
    },
  });

  const removeProject = useMutation({
    mutationFn: (project: AdminProject) =>
      api.deleteAdminProject(project.id, project.version, {
        confirmSlug,
        reason,
      }),
    onSuccess: () => {
      invalidateArchiveQueries(queryClient);
      setProjectTarget(null);
      setDialogError(null);
      setConfirmSlug("");
      setReason("");
      setNotice("Project permanently removed.");
    },
    onError: (error) => {
      setDialogError(
        error instanceof ApiError ? error.message : "The project could not be removed.",
      );
      if (error instanceof ApiError && error.status === 412) {
        void projectsQuery.refetch();
      }
    },
  });

  const closeUserDialog = () => {
    if (removeUser.isPending) {
      return;
    }
    setUserTarget(null);
    setDialogError(null);
    setConfirmUsername("");
    setReason("");
    setFieldError(null);
  };
  const closeProjectDialog = () => {
    if (removeProject.isPending) {
      return;
    }
    setProjectTarget(null);
    setDialogError(null);
    setConfirmSlug("");
    setReason("");
    setFieldError(null);
  };

  const currentUsername = session.data?.user?.username;
  const qPlaceholder =
    tab === "users"
      ? "Search by handle"
      : tab === "projects"
        ? "Search title, slug or author"
        : "Search action or target UUID";

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Moderation</h1>
      <p className={styles.lede}>
        Administrators can remove projects and accounts. Private drafts stay unreadable here; live
        pages open from the public reader.
      </p>

      <nav className={styles.tabs} aria-label="Moderation sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`${styles.tab} ${tab === item.id ? styles.tabActive : ""}`}
            aria-current={tab === item.id ? "page" : undefined}
            onClick={() => {
              setNotice(null);
              updateParams({ tab: item.id === "users" ? null : item.id, q: null }, { resetPage: true });
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className={styles.searchRow}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="admin-search">
            Search {tab}
          </label>
          <input
            id="admin-search"
            className={styles.search}
            type="search"
            value={searchText}
            maxLength={100}
            placeholder={qPlaceholder}
            autoComplete="off"
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
      </div>

      {notice ? (
        <div className={styles.notice} role="status">
          {notice}
        </div>
      ) : null}

      {activeLoading && !activeHasData ? (
        <p role="status" aria-busy="true">
          Loading {tab}…
        </p>
      ) : null}

      {activeError ? (
        <ErrorState error={activeError} onRetry={refetchActive} />
      ) : null}

      {tab === "users" && usersQuery.data ? (
        <div role="tabpanel" aria-label="Users">
          {usersQuery.data.results.length === 0 ? (
            <p className={styles.empty}>No users match this search.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Handle</th>
                    <th scope="col">Role</th>
                    <th scope="col">Joined</th>
                    <th scope="col">Projects</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {usersQuery.data.results.map((user) => {
                    const isSelf = user.username === currentUsername;
                    return (
                      <tr key={user.id}>
                        <td className={styles.mono}>{user.username}</td>
                        <td>{user.role === "admin" ? "Administrator" : "Member"}</td>
                        <td>
                          <time dateTime={user.joinedAt}>{formatDate(user.joinedAt)}</time>
                        </td>
                        <td>{user.projectCount}</td>
                        <td className={styles.actionCell}>
                          <button
                            type="button"
                            className={`${styles.actionButton} ${styles.danger}`}
                            disabled={isSelf}
                            title={isSelf ? "You cannot remove your own account." : undefined}
                            onClick={() => {
                              setNotice(null);
                              setDialogError(null);
                              setFieldError(null);
                              setConfirmUsername("");
                              setReason("");
                              setUserTarget(user);
                            }}
                          >
                            {isSelf ? "Remove (self disabled)" : "Remove account"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={usersQuery.data.page}
            pageSize={PAGE_SIZE}
            count={usersQuery.data.count}
            label="Users pagination"
            onPageChange={(next) =>
              updateParams({ page: next > 1 ? String(next) : null })
            }
          />
        </div>
      ) : null}

      {tab === "projects" && projectsQuery.data ? (
        <div role="tabpanel" aria-label="Projects">
          {projectsQuery.data.results.length === 0 ? (
            <p className={styles.empty}>No projects match this search.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">Author</th>
                    <th scope="col">Status</th>
                    <th scope="col">Version</th>
                    <th scope="col">Updated</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {projectsQuery.data.results.map((project) => {
                    const isLive =
                      project.status === "published" || project.status === "changes";
                    return (
                      <tr key={project.id}>
                        <td>{project.title}</td>
                        <td className={styles.mono}>{project.author}</td>
                        <td>
                          <StatusBadge status={project.status} />
                        </td>
                        <td>v{project.version}</td>
                        <td>
                          <time dateTime={project.updatedAt}>{formatDate(project.updatedAt)}</time>
                        </td>
                        <td className={styles.actionCell}>
                          {isLive ? (
                            <Link
                              className={styles.actionLink}
                              to={`/p/${project.slug}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              View live ↗
                            </Link>
                          ) : null}
                          {project.author === currentUsername ? (
                            <Link className={styles.actionLink} to={`/studio/${project.id}`}>
                              Edit yours
                            </Link>
                          ) : null}
                          <button
                            type="button"
                            className={`${styles.actionButton} ${styles.danger}`}
                            onClick={() => {
                              setNotice(null);
                              setDialogError(null);
                              setFieldError(null);
                              setConfirmSlug("");
                              setReason("");
                              setProjectTarget(project);
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={projectsQuery.data.page}
            pageSize={PAGE_SIZE}
            count={projectsQuery.data.count}
            label="Projects pagination"
            onPageChange={(next) =>
              updateParams({ page: next > 1 ? String(next) : null })
            }
          />
        </div>
      ) : null}

      {tab === "activity" && activityQuery.data ? (
        <div role="tabpanel" aria-label="Activity">
          {activityQuery.data.results.length === 0 ? (
            <p className={styles.empty}>No activity matches this search.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Target</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Projects affected</th>
                  </tr>
                </thead>
                <tbody>
                  {(activityQuery.data.results as AdminActivity[]).map((event) => (
                    <tr key={event.id}>
                      <td>
                        <time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time>
                      </td>
                      <td className={styles.mono}>{event.actorUsername}</td>
                      <td className={styles.mono}>{event.action}</td>
                      <td className={styles.mono}>
                        {event.targetType}
                        <br />
                        {event.targetId}
                      </td>
                      <td className={styles.reason}>{event.reason}</td>
                      <td>{event.affectedProjectCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={activityQuery.data.page}
            pageSize={PAGE_SIZE}
            count={activityQuery.data.count}
            label="Activity pagination"
            onPageChange={(next) =>
              updateParams({ page: next > 1 ? String(next) : null })
            }
          />
        </div>
      ) : null}

      <Modal
        open={Boolean(userTarget)}
        title="Remove this account?"
        onClose={closeUserDialog}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeUserDialog}
              disabled={removeUser.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="remove-user-form"
              className={styles.dangerButton}
              disabled={removeUser.isPending}
            >
              {removeUser.isPending ? "Removing…" : "Remove account"}
            </button>
          </>
        }
      >
        {dialogError ? (
          <div className={styles.dialogError} role="alert">
            {dialogError}
          </div>
        ) : null}
        {userTarget ? (
          <form
            id="remove-user-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmUsername !== userTarget.username) {
                setFieldError("Type the exact handle to confirm removal.");
                return;
              }
              if (reason.trim().length < 10 || reason.trim().length > 500) {
                setFieldError("Reason must be between 10 and 500 characters.");
                return;
              }
              setFieldError(null);
              removeUser.mutate(userTarget);
            }}
          >
            <p className={styles.dialogText}>
              This permanently removes <strong>{userTarget.username}</strong>, deletes{" "}
              <strong>{userTarget.projectCount}</strong>{" "}
              {userTarget.projectCount === 1 ? "project" : "projects"} with all their images, revokes
              every session and reserves the handle. It cannot be undone.
            </p>
            <div className={styles.dialogField}>
              <label className={styles.label} htmlFor="confirm-username">
                Type the handle to confirm
              </label>
              <input
                id="confirm-username"
                className={styles.input}
                value={confirmUsername}
                onChange={(event) => setConfirmUsername(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className={styles.dialogField}>
              <label className={styles.label} htmlFor="user-remove-reason">
                Reason (10–500 characters)
              </label>
              <textarea
                id="user-remove-reason"
                className={styles.textarea}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {fieldError ? (
              <p className={styles.error} role="alert">
                {fieldError}
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(projectTarget)}
        title="Remove this project?"
        onClose={closeProjectDialog}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeProjectDialog}
              disabled={removeProject.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="remove-project-form"
              className={styles.dangerButton}
              disabled={removeProject.isPending}
            >
              {removeProject.isPending ? "Removing…" : "Remove project"}
            </button>
          </>
        }
      >
        {dialogError ? (
          <div className={styles.dialogError} role="alert">
            {dialogError}
          </div>
        ) : null}
        {projectTarget ? (
          <form
            id="remove-project-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmSlug !== projectTarget.slug) {
                setFieldError("Type the exact project slug to confirm removal.");
                return;
              }
              if (reason.trim().length < 10 || reason.trim().length > 500) {
                setFieldError("Reason must be between 10 and 500 characters.");
                return;
              }
              setFieldError(null);
              removeProject.mutate(projectTarget);
            }}
          >
            <p className={styles.dialogText}>
              This permanently removes &ldquo;{projectTarget.title}&rdquo; by{" "}
              <strong>{projectTarget.author}</strong> ({projectTarget.status}, v
              {projectTarget.version}), including both editions and all image bytes. The slug is{" "}
              <code>{projectTarget.slug}</code>. It cannot be undone.
            </p>
            <div className={styles.dialogField}>
              <label className={styles.label} htmlFor="confirm-project-slug">
                Type the slug to confirm
              </label>
              <input
                id="confirm-project-slug"
                className={styles.input}
                value={confirmSlug}
                onChange={(event) => setConfirmSlug(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className={styles.dialogField}>
              <label className={styles.label} htmlFor="project-remove-reason">
                Reason (10–500 characters)
              </label>
              <textarea
                id="project-remove-reason"
                className={styles.textarea}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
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
