import type { ProjectStatus } from "../api/types";
import styles from "./StatusBadge.module.css";

const LABELS: Record<ProjectStatus, string> = {
  draft: "Draft",
  published: "Published",
  changes: "Published with changes",
  unpublished: "Unpublished",
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span className={`${styles.badge} ${styles[status]}`}>
      <span className={styles.symbol} aria-hidden="true">
        {status === "published" ? "●" : status === "changes" ? "◐" : status === "draft" ? "○" : "◌"}
      </span>
      {LABELS[status]}
    </span>
  );
}

