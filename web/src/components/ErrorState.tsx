import { ApiError } from "../api/client";
import styles from "./ErrorState.module.css";

export function ErrorState({
  error,
  onRetry,
  title,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
}) {
  const apiError = error instanceof ApiError ? error : null;
  const offline =
    navigator.onLine === false ||
    apiError?.code === "network_error" ||
    apiError?.status === 0;
  let heading = title ?? "Could not load this page";
  let message =
    apiError?.message ?? "Something went wrong while loading this content. Please try again.";

  if (offline) {
    heading = "You are offline";
    message = "Reconnect to the internet and retry. Your place in the archive will be here.";
  } else if (apiError?.status === 404) {
    heading = title ?? "Not found";
    message = "This item does not exist, was removed, or is private.";
  } else if (apiError?.status === 403) {
    heading = title ?? "Forbidden";
    message = apiError.message;
  } else if (apiError?.status === 429) {
    heading = "Too many requests";
    message = apiError.retryAfter
      ? `Please wait ${apiError.retryAfter} seconds and try again.`
      : apiError.message;
  }

  return (
    <div className={styles.box} role="alert">
      <h2 className={styles.heading}>{heading}</h2>
      <p className={styles.message}>{message}</p>
      {apiError?.requestId ? (
        <p className={styles.requestId}>Request ID: {apiError.requestId}</p>
      ) : null}
      {onRetry && !offline ? (
        <button type="button" className={styles.retry} onClick={onRetry}>
          Try again
        </button>
      ) : null}
      {onRetry && offline ? (
        <button type="button" className={styles.retry} onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

