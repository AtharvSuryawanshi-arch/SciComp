import type {
  AdminActivityPage,
  AdminProjectPage,
  AdminUserPage,
  EditorPayload,
  ErrorEnvelope,
  LoginRequest,
  OwnerProjectPage,
  PasswordChangeRequest,
  PublicCardPage,
  PublicDetail,
  RegisterRequest,
  SessionPayload,
  Tag,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;
  fields: Record<string, string[]>;
  requestId: string | null;
  retryAfter: string | null;

  constructor(
    status: number,
    code: string,
    message: string,
    fields: Record<string, string[]> = {},
    requestId: string | null = null,
    retryAfter: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

let csrfToken: string | null = null;
let sessionPromise: Promise<SessionPayload> | null = null;

export function getCsrfToken(): string | null {
  return csrfToken;
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

function parseError(status: number, data: unknown, response: Response): ApiError {
  const envelope = data as Partial<ErrorEnvelope> | null;
  const detail = envelope?.error;
  return new ApiError(
    status,
    detail?.code ?? "request_failed",
    detail?.message ?? `The request failed (${status}).`,
    detail?.fields ?? {},
    detail?.requestId ?? null,
    response.headers.get("Retry-After"),
  );
}

async function rawRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      credentials: "same-origin",
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      0,
      "network_error",
      navigator.onLine === false
        ? "You are offline. Reconnect and try again."
        : "Could not reach the server. Check your connection and try again.",
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw parseError(response.status, data, response);
  }
  return data as T;
}

export async function fetchSession(): Promise<SessionPayload> {
  const payload = await rawRequest<SessionPayload>("/session/");
  setCsrfToken(payload.csrfToken);
  return payload;
}

export async function ensureCsrfToken(): Promise<string> {
  if (csrfToken) {
    return csrfToken;
  }
  if (!sessionPromise) {
    sessionPromise = fetchSession().finally(() => {
      sessionPromise = null;
    });
  }
  await sessionPromise;
  return csrfToken ?? "";
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: BodyInit | undefined;

  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  if (unsafe) {
    const token = await ensureCsrfToken();
    headers["X-CSRFToken"] = token;
  }
  return rawRequest<T>(path, {
    method,
    body,
    signal: options.signal,
    headers,
  });
}

function queryString(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface ProjectQuery {
  q?: string;
  tag?: string;
  sort?: "newest" | "oldest";
  page?: number;
}

export const api = {
  session: fetchSession,

  async register(data: RegisterRequest): Promise<SessionPayload> {
    const payload = await apiRequest<SessionPayload>("/auth/register/", {
      method: "POST",
      body: data,
    });
    setCsrfToken(payload.csrfToken);
    return payload;
  },

  async login(data: LoginRequest): Promise<SessionPayload> {
    const payload = await apiRequest<SessionPayload>("/auth/login/", {
      method: "POST",
      body: data,
    });
    setCsrfToken(payload.csrfToken);
    return payload;
  },

  logout(): Promise<void> {
    return apiRequest<void>("/auth/logout/", { method: "POST" });
  },

  async changePassword(data: PasswordChangeRequest): Promise<SessionPayload> {
    const payload = await apiRequest<SessionPayload>("/auth/password/", {
      method: "POST",
      body: data,
    });
    setCsrfToken(payload.csrfToken);
    return payload;
  },

  getProjects(params: ProjectQuery, signal?: AbortSignal): Promise<PublicCardPage> {
    return apiRequest<PublicCardPage>(`/projects/${queryString({ ...params })}`, { signal });
  },

  getTags(signal?: AbortSignal): Promise<Tag[]> {
    return apiRequest<Tag[]>("/tags/", { signal });
  },

  getProject(slug: string, signal?: AbortSignal): Promise<PublicDetail> {
    return apiRequest<PublicDetail>(`/projects/${encodeURIComponent(slug)}/`, { signal });
  },

  getMyProjects(page: number, signal?: AbortSignal): Promise<OwnerProjectPage> {
    return apiRequest<OwnerProjectPage>(`/me/projects/${queryString({ page })}`, { signal });
  },

  getEditor(projectId: string, signal?: AbortSignal): Promise<EditorPayload> {
    return apiRequest<EditorPayload>(`/me/projects/${projectId}/`, { signal });
  },

  async publishProject(projectId: string, version: number): Promise<EditorPayload> {
    return apiRequest<EditorPayload>(`/me/projects/${projectId}/publish/`, {
      method: "POST",
      headers: { "If-Match": `"${version}"` },
    });
  },

  async unpublishProject(projectId: string, version: number): Promise<EditorPayload> {
    return apiRequest<EditorPayload>(`/me/projects/${projectId}/unpublish/`, {
      method: "POST",
      headers: { "If-Match": `"${version}"` },
    });
  },

  deleteProject(
    projectId: string,
    version: number,
    confirmSlug: string,
    reason?: string,
  ): Promise<void> {
    const body: Record<string, string> = { confirmSlug };
    if (reason !== undefined) {
      body.reason = reason;
    }
    return apiRequest<void>(`/me/projects/${projectId}/`, {
      method: "DELETE",
      headers: { "If-Match": `"${version}"` },
      body,
    });
  },

  getAdminUsers(q: string, page: number, signal?: AbortSignal): Promise<AdminUserPage> {
    return apiRequest<AdminUserPage>(`/admin/users/${queryString({ q, page })}`, { signal });
  },

  getAdminProjects(q: string, page: number, signal?: AbortSignal): Promise<AdminProjectPage> {
    return apiRequest<AdminProjectPage>(`/admin/projects/${queryString({ q, page })}`, {
      signal,
    });
  },

  getAdminActivity(q: string, page: number, signal?: AbortSignal): Promise<AdminActivityPage> {
    return apiRequest<AdminActivityPage>(`/admin/activity/${queryString({ q, page })}`, {
      signal,
    });
  },

  deleteAdminUser(
    userId: string,
    data: { confirmUsername: string; expectedProjectCount: number; reason: string },
  ): Promise<void> {
    return apiRequest<void>(`/admin/users/${userId}/`, {
      method: "DELETE",
      body: data,
    });
  },

  deleteAdminProject(
    projectId: string,
    version: number,
    data: { confirmSlug: string; reason: string },
  ): Promise<void> {
    return apiRequest<void>(`/admin/projects/${projectId}/`, {
      method: "DELETE",
      headers: { "If-Match": `"${version}"` },
      body: data,
    });
  },
};

