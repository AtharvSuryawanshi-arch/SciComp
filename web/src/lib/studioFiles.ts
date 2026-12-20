import { FIGURE_NAME_RE } from "./validation";

export const MAX_DOCUMENT_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_TOTAL_RAW_BYTES = 16 * 1024 * 1024;
export const MAX_FIGURES = 12;
export const MAX_PROJECTS = 30;
export const COVER_MIN = { width: 600, height: 375 };
export const BANNER_MIN = { width: 900, height: 300 };

export type SlotRole = "cover" | "banner" | "explanation" | "original" | "figure";
export type PrimaryRole = "cover" | "banner";
export type DocumentRole = "explanation" | "original";

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
const RESERVED_FIGURE_STEMS = new Set(["back1", "back2"]);

export function extensionOf(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

export function isImageFilename(name: string): boolean {
  return IMAGE_EXTENSIONS.includes(extensionOf(name));
}

export function canonicalPrimaryFilename(role: PrimaryRole, originalName: string): string {
  return `${role}${extensionOf(originalName)}`;
}

export function figureNameProblem(name: string): string | null {
  if (!isImageFilename(name)) {
    return "Use a PNG, JPEG or WebP image.";
  }
  if (!FIGURE_NAME_RE.test(name)) {
    return "Figure filenames must match ^[a-z0-9][a-z0-9_-]{0,62}\\.(png|jpe?g|webp)$. Rename the file and add it again.";
  }
  const stem = name.slice(0, name.lastIndexOf(".")).toLowerCase();
  if (RESERVED_FIGURE_STEMS.has(stem)) {
    return "The back1 and back2 names are reserved for cover and banner artwork. Rename the figure.";
  }
  return null;
}

function nameProblem(name: string): string | null {
  if (!name) {
    return "The file has no name.";
  }
  if (name === "." || name === ".." || name.startsWith(".")) {
    return "Hidden files and bare dot names are not accepted.";
  }
  if (name.includes("/") || name.includes("\\")) {
    return "Folders and paths are not accepted. Add individual files.";
  }
  if (name.includes("..")) {
    return "Traversal-style filenames are not accepted.";
  }
  if (name.includes("%")) {
    return "Encoded paths are not accepted. Rename the file with plain characters.";
  }
  if (name.includes("://") || name.includes(":")) {
    return "URLs and drive paths are not accepted. Add a local individual file.";
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return "The filename contains control characters.";
  }
  return null;
}

export interface IncomingAnalysis {
  role: SlotRole | null;
  error: string | null;
  assignable: boolean;
  name: string;
}

export function analyzeIncomingFile(file: File): IncomingAnalysis {
  const name = file.name;
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (relative) {
    return {
      role: null,
      error: "Folders are not accepted. Add the individual files inside the folder.",
      assignable: false,
      name,
    };
  }
  const problem = nameProblem(name);
  if (problem) {
    return { role: null, error: problem, assignable: false, name };
  }
  const extension = extensionOf(name);
  if (extension === ".md") {
    const lower = name.toLowerCase();
    if (lower === "mkd1.md" || lower === "md1.md") {
      return { role: "explanation", error: null, assignable: true, name };
    }
    if (lower === "mkd2.md" || lower === "md2.md") {
      return { role: "original", error: null, assignable: true, name };
    }
    return {
      role: null,
      error: "Unrecognized Markdown filename. Assign it to Explanation or Original manually.",
      assignable: true,
      name,
    };
  }
  if (!IMAGE_EXTENSIONS.includes(extension)) {
    return {
      role: null,
      error:
        "Only PNG, JPEG, WebP and Markdown .md files are accepted. SVG, GIF, PDF and archives are not accepted.",
      assignable: false,
      name,
    };
  }
  if (/^back1\.(png|jpe?g|webp)$/i.test(name)) {
    return { role: "cover", error: null, assignable: true, name };
  }
  if (/^back2\.(png|jpe?g|webp)$/i.test(name)) {
    return { role: "banner", error: null, assignable: true, name };
  }
  if (FIGURE_NAME_RE.test(name)) {
    return { role: "figure", error: null, assignable: true, name };
  }
  return {
    role: null,
    error:
      "Figure filenames must match ^[a-z0-9][a-z0-9_-]{0,62}\\.(png|jpe?g|webp)$. Rename it, or assign it to Cover or Banner manually.",
    assignable: true,
    name,
  };
}

export type DecodeMarkdownResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

export async function decodeMarkdownFile(file: File): Promise<DecodeMarkdownResult> {
  if (file.size > MAX_DOCUMENT_BYTES) {
    return { ok: false, error: "Markdown documents must be at most 256 KiB." };
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return await decodeStrict(bytes.subarray(3));
    }
    return await decodeStrict(bytes);
  } catch {
    return { ok: false, error: "The file could not be read." };
  }
}

async function decodeStrict(bytes: Uint8Array): Promise<DecodeMarkdownResult> {
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    return { ok: false, error: "Markdown documents must be at most 256 KiB." };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "Markdown must be strict UTF-8 without malformed bytes." };
  }
  if (text.includes("\u0000")) {
    return { ok: false, error: "Markdown must not contain NUL characters." };
  }
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!text.trim()) {
    return { ok: false, error: "Markdown documents must not be empty." };
  }
  return { ok: true, text };
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function loadImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        reject(new Error("Invalid image dimensions."));
        return;
      }
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => reject(new Error("Decode failed."));
    image.src = url;
  });
}
