import { Link } from "react-router-dom";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import styles from "./NotFoundPage.module.css";

export function NotFoundPage() {
  useDocumentTitle(`Page not found · ${siteConfig.name}`);
  useNoIndex();
  return (
    <div className={styles.page}>
      <p className={styles.code}>404</p>
      <h1 className={styles.title}>This page does not exist</h1>
      <p className={styles.text}>
        The address may be mistyped, or the project may have been removed. You can search the archive
        or go back to the recent projects.
      </p>
      <div className={styles.links}>
        <Link className={styles.primary} to="/">
          Recent projects
        </Link>
        <Link className={styles.secondary} to="/about">
          About the archive
        </Link>
      </div>
    </div>
  );
}

