import styles from "./Pagination.module.css";

export function Pagination({
  page,
  pageSize,
  count,
  onPageChange,
  label = "Pagination",
}: {
  page: number;
  pageSize: number;
  count: number;
  onPageChange: (page: number) => void;
  label?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(count / pageSize));
  if (count === 0) {
    return null;
  }
  return (
    <nav className={styles.nav} aria-label={label}>
      <button
        type="button"
        className={styles.button}
        onClick={() => onPageChange(page - 1)}
        disabled={page <= 1}
      >
        ← Previous
      </button>
      <span className={styles.status} aria-live="polite">
        Page {page} of {totalPages}
      </span>
      <button
        type="button"
        className={styles.button}
        onClick={() => onPageChange(page + 1)}
        disabled={page >= totalPages}
      >
        Next →
      </button>
    </nav>
  );
}

