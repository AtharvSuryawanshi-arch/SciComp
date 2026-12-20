import { z } from "zod";

export const TAG_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
export const FIGURE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]+$/;

export type UrlValidation =
  | { ok: true; value: string | null }
  | { ok: false; message: string };

export function normalizeGithubUrl(raw: string): UrlValidation {
  const value = raw.trim();
  if (!value) {
    return { ok: true, value: null };
  }
  if (value.length > 255) {
    return { ok: false, message: "The GitHub URL is too long." };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(value)) {
    return { ok: false, message: "The GitHub URL contains control characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, message: "Enter a full https://github.com/OWNER/REPO URL." };
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "github.com" ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return {
      ok: false,
      message:
        "Use a canonical https://github.com/OWNER/REPO URL with no credentials, port, query or fragment.",
    };
  }
  const authority = /^https:\/\/([^/?#]+)/.exec(value)?.[1] ?? "";
  if (authority.includes(":")) {
    return {
      ok: false,
      message:
        "Use a canonical https://github.com/OWNER/REPO URL with no credentials, port, query or fragment.",
    };
  }
  let path = parsed.pathname;
  if (path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  if (
    !path.startsWith("/") ||
    path.includes("//") ||
    path.includes("%") ||
    path.includes("\\")
  ) {
    return {
      ok: false,
      message: "Use simple ASCII path components: https://github.com/OWNER/REPO.",
    };
  }
  const segments = path.slice(1).split("/");
  if (segments.length !== 2) {
    return {
      ok: false,
      message: "Use exactly two path segments: https://github.com/OWNER/REPO.",
    };
  }
  const [owner, repo] = segments;
  if (
    !OWNER_RE.test(owner) ||
    !REPO_RE.test(repo) ||
    repo === "." ||
    repo === ".." ||
    repo.length > 100
  ) {
    return {
      ok: false,
      message: "The owner and repository must use simple ASCII path components.",
    };
  }
  return { ok: true, value: `https://github.com/${owner}/${repo}` };
}

export type TagsValidation =
  | { ok: true; tags: string[] }
  | { ok: false; message: string };

export function parseTagsInput(raw: string): TagsValidation {
  const tags = raw
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (tags.length < 1 || tags.length > 5) {
    return { ok: false, message: "Add between 1 and 5 tags, separated by commas." };
  }
  if (new Set(tags).size !== tags.length) {
    return { ok: false, message: "Tags must be distinct." };
  }
  for (const tag of tags) {
    if (!TAG_RE.test(tag)) {
      return {
        ok: false,
        message:
          "Each tag must be 1–24 lowercase letters, digits or hyphens, with no edge hyphen.",
      };
    }
  }
  return { ok: true, tags };
}

export interface MetadataFormValues {
  title: string;
  summary: string;
  tags: string;
  githubUrl: string;
  explanationAssisted: boolean;
  coverAlt: string;
  bannerAlt: string;
}

export const metadataFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Title must be between 3 and 100 characters.")
    .max(100, "Title must be between 3 and 100 characters."),
  summary: z
    .string()
    .trim()
    .min(20, "Summary must be between 20 and 280 characters.")
    .max(280, "Summary must be between 20 and 280 characters."),
  tags: z.string().superRefine((value, ctx) => {
    const parsed = parseTagsInput(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.message });
    }
  }),
  githubUrl: z.string().superRefine((value, ctx) => {
    const parsed = normalizeGithubUrl(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.message });
    }
  }),
  explanationAssisted: z.boolean(),
  coverAlt: z
    .string()
    .trim()
    .min(1, "Cover alt text must be between 1 and 180 characters.")
    .max(180, "Cover alt text must be between 1 and 180 characters."),
  bannerAlt: z
    .string()
    .trim()
    .min(1, "Banner alt text must be between 1 and 180 characters.")
    .max(180, "Banner alt text must be between 1 and 180 characters."),
});
