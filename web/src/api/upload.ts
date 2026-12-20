import { ApiError, ensureCsrfToken } from "./client";
import type { EditorPayload, UploadResult } from "./types";

interface UploadOptions {
  projectId?: string;
  method: "POST" | "PUT";
  formData: FormData;
  ifMatch?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export async function uploadProject(options: UploadOptions): Promise<UploadResult> {
  const token = await ensureCsrfToken();
  const url = options.projectId
    ? `/api/v1/me/projects/${options.projectId}/`
    : "/api/v1/me/projects/";

  return new Promise<UploadResult>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open(options.method, url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("X-CSRFToken", token);
    if (options.ifMatch !== undefined) {
      xhr.setRequestHeader("If-Match", `"${options.ifMatch}"`);
    }

    const abortHandler = () => xhr.abort();
    options.signal?.addEventListener("abort", abortHandler, { once: true });

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    const cleanup = () => {
      options.signal?.removeEventListener("abort", abortHandler);
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new ApiError(
          0,
          "network_error",
          navigator.onLine === false
            ? "You are offline. Reconnect and try again."
            : "The upload could not reach the server. Your work is still in this page.",
        ),
      );
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    xhr.onload = () => {
      cleanup();
      let data: any = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({
          payload: data as EditorPayload,
          etag: xhr.getResponseHeader("ETag"),
        });
        return;
      }
      const detail = data?.error;
      reject(
        new ApiError(
          xhr.status,
          detail?.code ?? "request_failed",
          detail?.message ?? `The upload failed (${xhr.status}).`,
          detail?.fields ?? {},
          detail?.requestId ?? null,
          xhr.getResponseHeader("Retry-After"),
        ),
      );
    };
    xhr.send(options.formData);
  });
}

