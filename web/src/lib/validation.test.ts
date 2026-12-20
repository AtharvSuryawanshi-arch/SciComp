import { describe, expect, it } from "vitest";
import {
  metadataFormSchema,
  normalizeGithubUrl,
  parseTagsInput,
} from "./validation";
import { safeInternalRedirect } from "./redirect";
import { formatDate } from "./format";

describe("normalizeGithubUrl", () => {
  it("accepts canonical GitHub URLs and normalizes a trailing slash", () => {
    expect(normalizeGithubUrl("https://github.com/Owner-1/repo.name/")).toEqual({
      ok: true,
      value: "https://github.com/Owner-1/repo.name",
    });
    expect(normalizeGithubUrl("  ")).toEqual({ ok: true, value: null });
  });

  it.each([
    "http://github.com/owner/repo",
    "https://github.com/owner/repo/extra",
    "https://github.com/owner",
    "https://user:pass@github.com/owner/repo",
    "https://github.com:443/owner/repo",
    "https://github.com/owner/repo?tab=readme",
    "https://github.com/owner/repo#readme",
    "https://github.com/owner/repo%2Fextra",
    "https://gitlab.com/owner/repo",
    "https://github.com/-owner/repo",
  ])("rejects %s", (value) => {
    expect(normalizeGithubUrl(value).ok).toBe(false);
  });
});

describe("parseTagsInput", () => {
  it("parses distinct lowercase tags", () => {
    expect(parseTagsInput(" pde, python, heat-transfer ")).toEqual({
      ok: true,
      tags: ["pde", "python", "heat-transfer"],
    });
  });
  it.each(["", "a,b,c,d,e,f", "pde,pde", "Bad", "-leading", "trailing-", "with space"])(
    "rejects %s",
    (value) => {
      expect(parseTagsInput(value).ok).toBe(false);
    },
  );
});

describe("metadataFormSchema", () => {
  const base = {
    title: "  A valid title  ",
    summary: "A summary that is comfortably longer than twenty characters.",
    tags: "one, two",
    githubUrl: "",
    explanationAssisted: false,
    coverAlt: "Cover description",
    bannerAlt: "Banner description",
  };
  it("trims and validates metadata", () => {
    const parsed = metadataFormSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.title).toBe("A valid title");
    }
  });
  it("rejects short summaries and bad URLs", () => {
    const parsed = metadataFormSchema.safeParse({
      ...base,
      summary: "too short",
      githubUrl: "http://github.com/a/b",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const paths = parsed.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("summary");
      expect(paths).toContain("githubUrl");
    }
  });
});

describe("safeInternalRedirect", () => {
  it("keeps internal routes with query and hash", () => {
    expect(safeInternalRedirect("/studio/abc?view=original#x")).toBe(
      "/studio/abc?view=original#x",
    );
  });
  it.each([
    "https://evil.example/x",
    "//evil.example/x",
    "/\\evil.example/x",
    "javascript:alert(1)",
    "",
    null,
    undefined,
  ])("rejects %s", (value) => {
    expect(safeInternalRedirect(value, "/safe")).toBe("/safe");
  });
});

describe("formatDate", () => {
  it("formats real UTC dates", () => {
    expect(formatDate("2026-03-14T23:59:59Z")).toBe("14 Mar 2026");
    expect(formatDate(null)).toBe("");
  });
});

