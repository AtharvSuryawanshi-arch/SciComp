import { Link, useRouteError } from "react-router-dom";
import { siteConfig } from "../config";
import { useDocumentTitle } from "../hooks/useDocument";
import styles from "./NotFoundPage.module.css";

export function RouteErrorPage() {
  useDocumentTitle(`Something went wrong · ${siteConfig.name}`);
  const error = useRouteError();
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: number }).status)
      : null;
  const detail =
    status === 404
      ? "The page could not be found."
      : "An unexpected error interrupted this page. Your account and saved drafts are unaffected.";

  return (
    <div className={styles.page}>
      <p className={styles.code}>{status ? status : "ERROR"}</p>
      <h1 className={styles.title}>Something went wrong</h1>
      <p className={styles.text}>{detail}</p>
      <div className={styles.links}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => window.location.reload()}
        >
          Reload page
        </button>
        <Link className={styles.secondary} to="/">
          Recent projects
        </Link>
      </div>
    </div>
  );
}

