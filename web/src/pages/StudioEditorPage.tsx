import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import type { FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ApiError, api } from "../api/client";
import type { AssetDescriptor, BundleMetadata, EditorPayload } from "../api/types";
import { uploadProject } from "../api/upload";
import { useSessionQuery } from "../auth/hooks";
import { ErrorState } from "../components/ErrorState";
import { Modal } from "../components/Modal";
import { ReaderContent } from "../components/ReaderContent";
import type { ReaderData, ReaderView } from "../components/ReaderContent";
import { StatusBadge } from "../components/StatusBadge";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { formatBytes, formatDate } from "../lib/format";
import { invalidateArchiveQueries } from "../lib/invalidate";
import { analyzeMarkdown } from "../lib/markdown";
import {
  BANNER_MIN,
  COVER_MIN,
  MAX_DOCUMENT_BYTES,
  MAX_FIGURES,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_RAW_BYTES,
  analyzeIncomingFile,
  byteLength,
  canonicalPrimaryFilename,
  decodeMarkdownFile,
  extensionOf,
  figureNameProblem,
  isImageFilename,
  loadImageDimensions,
} from "../lib/studioFiles";
import type { SlotRole } from "../lib/studioFiles";
import {
  metadataFormSchema,
  normalizeGithubUrl,
  parseTagsInput,
} from "../lib/validation";
import type { MetadataFormValues } from "../lib/validation";
import styles from "./StudioEditorPage.module.css";

const STEPS = [
  { id: "basics", label: "Basics" },
  { id: "files", label: "Files" },
  { id: "preview", label: "Preview" },
] as const;
type Step = (typeof STEPS)[number]["id"];

const INITIAL_METADATA: MetadataFormValues = {
  title: "",
  summary: "",
  tags: "",
  githubUrl: "",
  explanationAssisted: false,
  coverAlt: "",
  bannerAlt: "",
};

const META_FIELDS: (keyof MetadataFormValues)[] = [
  "title",
  "summary",
  "tags",
  "githubUrl",
  "explanationAssisted",
  "coverAlt",
  "bannerAlt",
];

interface PendingImage {
  id: string;
  file: File;
  url: string;
  name: string;
  byteSize: number;
  width: number;
  height: number;
}

interface FileCandidate {
  id: string;
  file: File;
  name: string;
  byteSize: number;
  error: string | null;
  assignable: boolean;
}

interface SaveInput {
  formData: FormData;
  wasNew: boolean;
  projectId?: string;
  version?: number;
}

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function metadataFromPayload(payload: EditorPayload): MetadataFormValues {
  return {
    title: payload.title,
    summary: payload.summary,
    tags: payload.tags.join(", "),
    githubUrl: payload.githubUrl ?? "",
    explanationAssisted: payload.explanationAssisted,
    coverAlt: payload.cover.alt,
    bannerAlt: payload.banner.alt,
  };
}

function pendingKey(image: PendingImage): string {
  return `${image.file.name}:${image.file.size}:${image.file.lastModified}`;
}

function buildSignature(
  metadata: MetadataFormValues,
  explanation: string,
  original: string,
  retainedCover: AssetDescriptor | null,
  retainedBanner: AssetDescriptor | null,
  retainedFigures: AssetDescriptor[],
  newCover: PendingImage | null,
  newBanner: PendingImage | null,
  newFigures: PendingImage[],
  candidates: FileCandidate[],
): string {
  return JSON.stringify({
    metadata: {
      title: metadata.title,
      summary: metadata.summary,
      tags: metadata.tags,
      githubUrl: metadata.githubUrl,
      explanationAssisted: metadata.explanationAssisted,
      coverAlt: metadata.coverAlt,
      bannerAlt: metadata.bannerAlt,
    },
    explanation,
    original,
    cover: newCover ? `new:${pendingKey(newCover)}` : retainedCover ? `saved:${retainedCover.id}` : null,
    banner: newBanner ? `new:${pendingKey(newBanner)}` : retainedBanner ? `saved:${retainedBanner.id}` : null,
    figures: [
      ...retainedFigures.map((figure) => `saved:${figure.id}`),
      ...newFigures.map((figure) => `new:${pendingKey(figure)}`),
    ].sort(),
    candidates: candidates
      .map((candidate) => `${candidate.name}:${candidate.error ?? ""}:${candidate.assignable}`)
      .sort(),
  });
}

function roleLabel(role: SlotRole): string {
  if (role === "cover") return "cover";
  if (role === "banner") return "banner";
  if (role === "explanation") return "explanation";
  if (role === "original") return "original";
  return "figure";
}

export function StudioEditorRoute() {
  const { id } = useParams();
  return <StudioEditorPage key={id ?? "new"} />;
}

export function StudioEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const sessionQuery = useSessionQuery();

  const form = useForm<MetadataFormValues>({
    resolver: zodResolver(metadataFormSchema),
    defaultValues: INITIAL_METADATA,
    mode: "onTouched",
  });
  const watchedValues = form.watch();
  const errors = form.formState.errors;

  const [step, setStep] = useState<Step>("basics");
  const [previewView, setPreviewView] = useState<ReaderView>("explanation");
  const [explanationText, setExplanationText] = useState("");
  const [originalText, setOriginalText] = useState("");
  const [retainedCover, setRetainedCover] = useState<AssetDescriptor | null>(null);
  const [retainedBanner, setRetainedBanner] = useState<AssetDescriptor | null>(null);
  const [retainedFigures, setRetainedFigures] = useState<AssetDescriptor[]>([]);
  const [newCover, setNewCover] = useState<PendingImage | null>(null);
  const [newBanner, setNewBanner] = useState<PendingImage | null>(null);
  const [newFigures, setNewFigures] = useState<PendingImage[]>([]);
  const [candidates, setCandidates] = useState<FileCandidate[]>([]);
  const [serverState, setServerState] = useState<EditorPayload | null>(null);
  const [hydrated, setHydrated] = useState(isNew);
  const hydratedRef = useRef(isNew);
  const [baselineSignature, setBaselineSignature] = useState(() =>
    buildSignature(INITIAL_METADATA, "", "", null, null, [], null, null, [], []),
  );
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState(false);
  const [fileErrors, setFileErrors] = useState<Record<string, string[]>>({});
  const [notice, setNotice] = useState<string | null>(
    ((location.state as { notice?: string } | null)?.notice ?? null) as string | null,
  );
  const [progress, setProgress] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthUsername, setReauthUsername] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthError, setReauthError] = useState<string | null>(null);

  const objectUrlsRef = useRef<Set<string>>(new Set());
  const suppressBlockRef = useRef(false);
  const bulkInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const explanationInputRef = useRef<HTMLInputElement>(null);
  const originalInputRef = useRef<HTMLInputElement>(null);
  const figuresInputRef = useRef<HTMLInputElement>(null);

  const editorQuery = useQuery({
    queryKey: ["editor", id],
    queryFn: ({ signal }) => api.getEditor(id as string, signal),
    enabled: !isNew,
    retry: 1,
  });

  const availableFigureNames = useMemo(
    () =>
      new Set([
        ...retainedFigures.map((figure) => figure.name),
        ...newFigures.map((figure) => figure.name),
      ]),
    [retainedFigures, newFigures],
  );
  const explanationAnalysis = useMemo(
    () => analyzeMarkdown(explanationText, availableFigureNames),
    [explanationText, availableFigureNames],
  );
  const originalAnalysis = useMemo(
    () => analyzeMarkdown(originalText, availableFigureNames),
    [originalText, availableFigureNames],
  );
  const usedFigures = useMemo(
    () => new Set([...explanationAnalysis.used, ...originalAnalysis.used]),
    [explanationAnalysis, originalAnalysis],
  );
  const unusedFigureNames = useMemo(
    () => [...availableFigureNames].filter((name) => !usedFigures.has(name)).sort(),
    [availableFigureNames, usedFigures],
  );

  const clientIssues = useMemo(() => {
    const issues: Record<string, string[]> = {};
    const add = (key: string, message: string) => {
      (issues[key] ??= []).push(message);
    };
    if (!newCover && !retainedCover) {
      add("cover", "A cover image is required.");
    }
    if (newCover) {
      if (newCover.byteSize > MAX_IMAGE_BYTES) {
        add("cover", "Images must be at most 4 MiB each.");
      }
      if (newCover.width < COVER_MIN.width || newCover.height < COVER_MIN.height) {
        add(
          "cover",
          `Cover artwork must be at least ${COVER_MIN.width}×${COVER_MIN.height} after orientation.`,
        );
      }
    }
    if (!newBanner && !retainedBanner) {
      add("banner", "A banner image is required.");
    }
    if (newBanner) {
      if (newBanner.byteSize > MAX_IMAGE_BYTES) {
        add("banner", "Images must be at most 4 MiB each.");
      }
      if (newBanner.width < BANNER_MIN.width || newBanner.height < BANNER_MIN.height) {
        add(
          "banner",
          `Banner artwork must be at least ${BANNER_MIN.width}×${BANNER_MIN.height} after orientation.`,
        );
      }
    }
    const explanationBytes = byteLength(explanationText);
    if (!explanationText.trim()) {
      add("explanation", "An explanation Markdown document is required.");
    }
    if (explanationBytes > MAX_DOCUMENT_BYTES) {
      add("explanation", "Markdown documents must be at most 256 KiB.");
    }
    if (explanationText.includes("\u0000")) {
      add("explanation", "Markdown must not contain NUL characters.");
    }
    for (const message of explanationAnalysis.errors) {
      add("explanation", message);
    }
    const originalBytes = byteLength(originalText);
    if (!originalText.trim()) {
      add("original", "An original Markdown document is required.");
    }
    if (originalBytes > MAX_DOCUMENT_BYTES) {
      add("original", "Markdown documents must be at most 256 KiB.");
    }
    if (originalText.includes("\u0000")) {
      add("original", "Markdown must not contain NUL characters.");
    }
    for (const message of originalAnalysis.errors) {
      add("original", message);
    }
    for (const name of unusedFigureNames) {
      add(
        "figures",
        `Figure '${name}' is not used in either document. Remove it or reference it with ![alt](${name}).`,
      );
    }
    const names = [
      ...retainedFigures.map((figure) => figure.name),
      ...newFigures.map((figure) => figure.name),
    ];
    if (new Set(names).size !== names.length) {
      add("figures", "Figure names must be unique.");
    }
    if (names.length > MAX_FIGURES) {
      add("figures", `A bundle may contain at most ${MAX_FIGURES} figures.`);
    }
    for (const figure of newFigures) {
      if (figure.byteSize > MAX_IMAGE_BYTES) {
        add("figures", "Images must be at most 4 MiB each.");
      }
      if (figure.width * figure.height > 16_000_000) {
        add("figures", "Images are limited to 16 megapixels.");
      }
      const problem = figureNameProblem(figure.name);
      if (problem) {
        add("figures", `${figure.name}: ${problem}`);
      }
    }
    const rawTotal =
      explanationBytes +
      originalBytes +
      (newCover?.byteSize ?? 0) +
      (newBanner?.byteSize ?? 0) +
      newFigures.reduce((total, figure) => total + figure.byteSize, 0);
    if (rawTotal > MAX_TOTAL_RAW_BYTES) {
      add("files", "The total raw files in one save must be at most 16 MiB.");
    }
    return issues;
  }, [
    newCover,
    retainedCover,
    newBanner,
    retainedBanner,
    newFigures,
    retainedFigures,
    explanationText,
    originalText,
    explanationAnalysis,
    originalAnalysis,
    unusedFigureNames,
  ]);

  const currentSignature = buildSignature(
    watchedValues,
    explanationText,
    originalText,
    retainedCover,
    retainedBanner,
    retainedFigures,
    newCover,
    newBanner,
    newFigures,
    candidates,
  );
  const isDirty = hydrated && currentSignature !== baselineSignature;

  useDocumentTitle(
    `${serverState?.title ?? (isNew ? "New project" : "Edit project")} · Studio · ${siteConfig.name}`,
  );
  useNoIndex();

  const releasePending = useCallback((image: PendingImage) => {
    if (objectUrlsRef.current.delete(image.url)) {
      URL.revokeObjectURL(image.url);
    }
  }, []);

  const releaseAllPending = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
  }, []);

  const makePending = useCallback(async (file: File): Promise<{ pending?: PendingImage; error?: string }> => {
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    try {
      const dimensions = await loadImageDimensions(url);
      return {
        pending: {
          id: makeId(),
          file,
          url,
          name: file.name,
          byteSize: file.size,
          width: dimensions.width,
          height: dimensions.height,
        } satisfies PendingImage,
      };
    } catch {
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
      return {
        error:
          "This browser could not decode the image. Check that it is a valid PNG, JPEG or WebP file.",
      };
    }
  }, []);

  const hydrateFromPayload = useCallback(
    (payload: EditorPayload) => {
      releaseAllPending();
      setNewCover(null);
      setNewBanner(null);
      setNewFigures([]);
      setCandidates([]);
      const metadata = metadataFromPayload(payload);
      form.reset(metadata);
      setExplanationText(payload.explanation);
      setOriginalText(payload.original);
      setRetainedCover(payload.cover);
      setRetainedBanner(payload.banner);
      setRetainedFigures(payload.figures);
      setServerState(payload);
      setBaselineSignature(
        buildSignature(
          metadata,
          payload.explanation,
          payload.original,
          payload.cover,
          payload.banner,
          payload.figures,
          null,
          null,
          [],
          [],
        ),
      );
      setHydrated(true);
      hydratedRef.current = true;
    },
    [form, releaseAllPending],
  );

  useEffect(() => {
    if (hydratedRef.current || isNew) {
      return;
    }
    if (editorQuery.data) {
      hydrateFromPayload(editorQuery.data);
    }
  }, [hydrateFromPayload, editorQuery.data, isNew]);

  useEffect(() => {
    return () => {
      releaseAllPending();
    };
  }, [releaseAllPending]);

  useEffect(() => {
    if (isDirty && notice) {
      setNotice(null);
    }
  }, [isDirty, notice]);

  useEffect(() => {
    if (!isDirty) {
      return;
    }
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty &&
      !suppressBlockRef.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );

  const makeCandidate = useCallback(
    (file: File, error: string | null, assignable: boolean, name?: string): FileCandidate => ({
      id: makeId(),
      file,
      name: name ?? file.name,
      byteSize: file.size,
      error,
      assignable,
    }),
    [],
  );

  const addCandidate = useCallback(
    (file: File, error: string | null, assignable: boolean, name?: string) => {
      setCandidates((previous) => [...previous, makeCandidate(file, error, assignable, name)]);
    },
    [makeCandidate],
  );

  const processIncomingFiles = useCallback(
    async (files: File[], extraCandidates: FileCandidate[] = []) => {
      const analyses = files.map((file) => ({ file, ...analyzeIncomingFile(file) }));
      const roleCounts = new Map<SlotRole, number>();
      const figureNameCounts = new Map<string, number>();
      for (const item of analyses) {
        if (item.role) {
          roleCounts.set(item.role, (roleCounts.get(item.role) ?? 0) + 1);
        }
        if (item.role === "figure") {
          figureNameCounts.set(item.name, (figureNameCounts.get(item.name) ?? 0) + 1);
        }
      }
      const existingFigureNames = new Set([
        ...retainedFigures.map((figure) => figure.name),
        ...newFigures.map((figure) => figure.name),
      ]);
      const nextCandidates: FileCandidate[] = [...extraCandidates];
      const pendingFigures: PendingImage[] = [];
      let coverPending: PendingImage | null = null;
      let bannerPending: PendingImage | null = null;
      let explanationPending: string | null = null;
      let originalPending: string | null = null;

      for (const item of analyses) {
        const push = (error: string | null, assignable = true) => {
          nextCandidates.push(makeCandidate(item.file, error, assignable));
        };
        if (!item.assignable) {
          push(item.error ?? "This file cannot be accepted.", false);
          continue;
        }
        if (!item.role) {
          push(item.error, true);
          continue;
        }
        if (
          (item.role === "cover" ||
            item.role === "banner" ||
            item.role === "explanation" ||
            item.role === "original") &&
          (roleCounts.get(item.role) ?? 0) > 1
        ) {
          push(
            `More than one file looks like the ${roleLabel(item.role)} slot. Assign the correct one manually or remove duplicates.`,
            true,
          );
          continue;
        }
        if (item.role === "figure") {
          const problem = figureNameProblem(item.name);
          if (problem) {
            push(problem, true);
            continue;
          }
          if ((figureNameCounts.get(item.name) ?? 0) > 1) {
            push(
              `Duplicate figure name '${item.name}' in this selection. Keep one or rename the other.`,
              true,
            );
            continue;
          }
          if (existingFigureNames.has(item.name)) {
            push(
              `Figure '${item.name}' already exists. Remove the old one or use a different name.`,
              true,
            );
            continue;
          }
          if (retainedFigures.length + newFigures.length + pendingFigures.length >= MAX_FIGURES) {
            push(`A bundle may contain at most ${MAX_FIGURES} figures.`, true);
            continue;
          }
          const made = await makePending(item.file);
          if (made.pending) {
            pendingFigures.push(made.pending);
          } else {
            push(made.error ?? "The image could not be decoded.", true);
          }
          continue;
        }
        if (item.role === "cover" || item.role === "banner") {
          const made = await makePending(item.file);
          if (!made.pending) {
            push(made.error ?? "The image could not be decoded.", true);
            continue;
          }
          if (item.role === "cover") {
            if (coverPending) {
              releasePending(coverPending);
            }
            coverPending = made.pending;
          } else {
            if (bannerPending) {
              releasePending(bannerPending);
            }
            bannerPending = made.pending;
          }
          continue;
        }
        const decoded = await decodeMarkdownFile(item.file);
        if (!decoded.ok) {
          push(decoded.error, true);
          continue;
        }
        if (item.role === "explanation") {
          explanationPending = decoded.text;
        } else {
          originalPending = decoded.text;
        }
      }

      if (coverPending) {
        if (newCover) {
          releasePending(newCover);
        }
        setNewCover(coverPending);
      }
      if (bannerPending) {
        if (newBanner) {
          releasePending(newBanner);
        }
        setNewBanner(bannerPending);
      }
      if (explanationPending !== null) {
        setExplanationText(explanationPending);
      }
      if (originalPending !== null) {
        setOriginalText(originalPending);
      }
      if (pendingFigures.length > 0) {
        setNewFigures((previous) => [...previous, ...pendingFigures]);
      }
      if (nextCandidates.length > 0) {
        setCandidates((previous) => [...previous, ...nextCandidates]);
      }
    },
    [makeCandidate, makePending, newBanner, newCover, newFigures, releasePending, retainedFigures],
  );

  const handleSlotFile = useCallback(
    async (role: "cover" | "banner" | "explanation" | "original" | "figure", file: File) => {
      const analysis = analyzeIncomingFile(file);
      if (!analysis.assignable) {
        setFileErrors((previous) => ({
          ...previous,
          [role === "figure" ? "figures" : role]: [analysis.error ?? "This file is not accepted."],
        }));
        return;
      }
      if (role === "cover" || role === "banner") {
        if (!isImageFilename(file.name)) {
          setFileErrors((previous) => ({
            ...previous,
            [role]: ["Use a PNG, JPEG or WebP image."],
          }));
          return;
        }
        const made = await makePending(file);
        if (!made.pending) {
          setFileErrors((previous) => ({
            ...previous,
            [role]: [made.error ?? "The image could not be decoded."],
          }));
          return;
        }
        if (role === "cover") {
          if (newCover) releasePending(newCover);
          setNewCover(made.pending);
        } else {
          if (newBanner) releasePending(newBanner);
          setNewBanner(made.pending);
        }
        return;
      }
      if (role === "explanation" || role === "original") {
        if (extensionOf(file.name) !== ".md") {
          setFileErrors((previous) => ({
            ...previous,
            [role]: ["Load a .md Markdown file."],
          }));
          return;
        }
        const decoded = await decodeMarkdownFile(file);
        if (!decoded.ok) {
          setFileErrors((previous) => ({ ...previous, [role]: [decoded.error] }));
          return;
        }
        if (role === "explanation") {
          setExplanationText(decoded.text);
        } else {
          setOriginalText(decoded.text);
        }
        return;
      }
      const problem = figureNameProblem(file.name);
      if (problem) {
        addCandidate(file, problem, true);
        return;
      }
      const existingNames = new Set([
        ...retainedFigures.map((figure) => figure.name),
        ...newFigures.map((figure) => figure.name),
      ]);
      if (existingNames.has(file.name)) {
        setFileErrors((previous) => ({
          ...previous,
          figures: [`Figure '${file.name}' already exists. Remove the old one or rename this file.`],
        }));
        return;
      }
      if (retainedFigures.length + newFigures.length >= MAX_FIGURES) {
        setFileErrors((previous) => ({
          ...previous,
          figures: [`A bundle may contain at most ${MAX_FIGURES} figures.`],
        }));
        return;
      }
      const made = await makePending(file);
      if (!made.pending) {
        setFileErrors((previous) => ({
          ...previous,
          figures: [made.error ?? "The image could not be decoded."],
        }));
        return;
      }
      setNewFigures((previous) => [...previous, made.pending as PendingImage]);
    },
    [
      addCandidate,
      makePending,
      newBanner,
      newCover,
      newFigures,
      releasePending,
      retainedFigures,
    ],
  );

  const assignCandidate = useCallback(
    async (candidate: FileCandidate, role: SlotRole) => {
      if (!candidate.assignable) {
        return;
      }
      const file = candidate.file;
      let error: string | null = null;
      if (role === "cover" || role === "banner") {
        if (!isImageFilename(file.name)) {
          error = "Only PNG, JPEG or WebP images can be used for cover or banner.";
        } else {
          const made = await makePending(file);
          if (!made.pending) {
            error = made.error ?? "The image could not be decoded.";
          } else if (role === "cover") {
            if (newCover) releasePending(newCover);
            setNewCover(made.pending);
          } else {
            if (newBanner) releasePending(newBanner);
            setNewBanner(made.pending);
          }
        }
      } else if (role === "explanation" || role === "original") {
        if (extensionOf(file.name) !== ".md") {
          error = "Only .md Markdown files can fill a document slot.";
        } else {
          const decoded = await decodeMarkdownFile(file);
          if (!decoded.ok) {
            error = decoded.error;
          } else if (role === "explanation") {
            setExplanationText(decoded.text);
          } else {
            setOriginalText(decoded.text);
          }
        }
      } else {
        const problem = figureNameProblem(file.name);
        const existingNames = new Set([
          ...retainedFigures.map((figure) => figure.name),
          ...newFigures.map((figure) => figure.name),
        ]);
        if (problem) {
          error = problem;
        } else if (existingNames.has(file.name)) {
          error = `Figure '${file.name}' already exists.`;
        } else if (retainedFigures.length + newFigures.length >= MAX_FIGURES) {
          error = `A bundle may contain at most ${MAX_FIGURES} figures.`;
        } else {
          const made = await makePending(file);
          if (!made.pending) {
            error = made.error ?? "The image could not be decoded.";
          } else {
            setNewFigures((previous) => [...previous, made.pending as PendingImage]);
          }
        }
      }
      if (error) {
        setCandidates((previous) =>
          previous.map((item) =>
            item.id === candidate.id ? { ...item, error } : item,
          ),
        );
        return;
      }
      setCandidates((previous) => previous.filter((item) => item.id !== candidate.id));
    },
    [makePending, newBanner, newCover, newFigures, releasePending, retainedFigures],
  );

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const items = Array.from(event.dataTransfer.items ?? []);
    const folderCandidates: FileCandidate[] = [];
    for (const item of items) {
      const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        const folderFile = new File([], entry.name);
        folderCandidates.push(
          makeCandidate(
            folderFile,
            "Folders are not accepted. Add the individual files inside the folder.",
            false,
            `${entry.name} (folder)`,
          ),
        );
      }
    }
    const files = Array.from(event.dataTransfer.files ?? []);
    void processIncomingFiles(files, folderCandidates);
  };

  const clearNewCover = () => {
    if (newCover) {
      releasePending(newCover);
      setNewCover(null);
    }
  };
  const clearNewBanner = () => {
    if (newBanner) {
      releasePending(newBanner);
      setNewBanner(null);
    }
  };

  const issuesFor = (key: string) => [
    ...(clientIssues[key] ?? []),
    ...(fileErrors[key] ?? []),
  ];

  const previewCover: AssetDescriptor | null = newCover
    ? {
        id: `local-${newCover.id}`,
        name: "cover",
        url: newCover.url,
        width: newCover.width,
        height: newCover.height,
        alt: watchedValues.coverAlt.trim(),
        byteSize: newCover.byteSize,
      }
    : retainedCover
      ? { ...retainedCover, alt: watchedValues.coverAlt.trim() }
      : null;
  const previewBanner: AssetDescriptor | null = newBanner
    ? {
        id: `local-${newBanner.id}`,
        name: "banner",
        url: newBanner.url,
        width: newBanner.width,
        height: newBanner.height,
        alt: watchedValues.bannerAlt.trim(),
        byteSize: newBanner.byteSize,
      }
    : retainedBanner
      ? { ...retainedBanner, alt: watchedValues.bannerAlt.trim() }
      : null;
  const previewFigures: AssetDescriptor[] = [
    ...retainedFigures,
    ...newFigures.map((figure) => ({
      id: `local-${figure.id}`,
      name: figure.name,
      url: figure.url,
      width: figure.width,
      height: figure.height,
      alt: "",
      byteSize: figure.byteSize,
    })),
  ];
  const parsedPreview = metadataFormSchema.safeParse(watchedValues);
  const previewGithub = normalizeGithubUrl(watchedValues.githubUrl);
  const previewTags = parsedPreview.success
    ? parseTagsInput(parsedPreview.data.tags)
    : parseTagsInput(watchedValues.tags);
  const previewData: ReaderData = {
    title: parsedPreview.success ? parsedPreview.data.title : watchedValues.title.trim(),
    summary: parsedPreview.success ? parsedPreview.data.summary : watchedValues.summary.trim(),
    tags: previewTags.ok ? previewTags.tags : [],
    author: sessionQuery.data?.user?.username ?? serverState?.author ?? "",
    firstPublishedAt: serverState?.firstPublishedAt ?? null,
    lastPublishedAt: serverState?.lastPublishedAt ?? null,
    githubUrl: previewGithub.ok ? previewGithub.value : null,
    explanationAssisted: watchedValues.explanationAssisted,
    explanation: explanationText,
    original: originalText,
    cover: previewCover,
    banner: previewBanner,
    figures: previewFigures,
  };

  const openReauth = () => {
    setReauthUsername(sessionQuery.data?.user?.username ?? serverState?.author ?? "");
    setReauthPassword("");
    setReauthError(null);
    setReauthOpen(true);
  };

  const handleServerError = (error: unknown, kind: "save" | "publish") => {
    if (!(error instanceof ApiError)) {
      setGeneralError("Something went wrong. Please try again.");
      return;
    }
    if (error.status === 401) {
      openReauth();
      setGeneralError("Your session expired. Sign in again to keep saving. Your work stays in this page.");
      return;
    }
    if (error.status === 412) {
      setStaleError(true);
      setGeneralError(null);
      return;
    }
    if (kind === "save") {
      const mapped: Record<string, string[]> = {};
      let hasMetaError = false;
      let hasFileError = false;
      for (const [path, messages] of Object.entries(error.fields)) {
        if (path.startsWith("metadata.")) {
          const field = path.slice("metadata.".length).split(".")[0];
          if (META_FIELDS.includes(field as keyof MetadataFormValues)) {
            form.setError(field as FieldPath<MetadataFormValues>, {
              type: "server",
              message: messages.join(" "),
            });
            hasMetaError = true;
          } else {
            (mapped.files ??= []).push(...messages);
            hasFileError = true;
          }
        } else if (["cover", "banner", "explanation", "original", "figures"].includes(path)) {
          (mapped[path] ??= []).push(...messages);
          hasFileError = true;
        } else {
          (mapped.files ??= []).push(...messages);
          hasFileError = true;
        }
      }
      if (hasFileError) {
        setFileErrors(mapped);
        setStep("files");
      }
      if (hasMetaError) {
        setStep("basics");
      }
      setGeneralError(error.message);
      return;
    }
    setGeneralError(error.message);
  };

  const saveMutation = useMutation({
    mutationFn: (input: SaveInput) =>
      uploadProject({
        projectId: input.projectId,
        method: input.wasNew ? "POST" : "PUT",
        formData: input.formData,
        ifMatch: input.wasNew ? undefined : input.version,
        onProgress: (percent) => setProgress(percent),
      }),
    onSuccess: (result, input) => {
      const payload = result.payload;
      queryClient.setQueryData(["editor", payload.id], payload);
      hydrateFromPayload(payload);
      invalidateArchiveQueries(queryClient);
      setFileErrors({});
      setGeneralError(null);
      setStaleError(false);
      if (input.wasNew) {
        suppressBlockRef.current = true;
        navigate(`/studio/${payload.id}`, { replace: true, state: { notice: "Draft saved." } });
        window.setTimeout(() => {
          suppressBlockRef.current = false;
        }, 0);
      } else {
        setNotice("Draft saved.");
      }
    },
    onError: (error) => handleServerError(error, "save"),
    onSettled: () => setProgress(null),
  });

  const publishMutation = useMutation({
    mutationFn: (input: { id: string; version: number }) =>
      api.publishProject(input.id, input.version),
    onSuccess: (payload) => {
      queryClient.setQueryData(["editor", payload.id], payload);
      hydrateFromPayload(payload);
      invalidateArchiveQueries(queryClient);
      setFileErrors({});
      setGeneralError(null);
      setStaleError(false);
      setNotice("Project published. The public reader now shows this edition.");
    },
    onError: (error) => handleServerError(error, "publish"),
  });

  const reauthMutation = useMutation({
    mutationFn: () => api.login({ username: reauthUsername.trim(), password: reauthPassword }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["session"], payload);
      setReauthOpen(false);
      setReauthPassword("");
      setReauthError(null);
      setGeneralError("Signed in again. Press Save draft to continue.");
    },
    onError: (error) => {
      setReauthError(
        error instanceof ApiError ? error.message : "Sign in failed. Check your password and retry.",
      );
    },
  });

  const reloadFromServer = async () => {
    const result = await editorQuery.refetch();
    if (result.data) {
      queryClient.setQueryData(["editor", result.data.id], result.data);
      hydrateFromPayload(result.data);
      setStaleError(false);
      setGeneralError(null);
      setFileErrors({});
      setNotice("Loaded the latest saved version.");
    }
  };

  const handleSave = async () => {
    setGeneralError(null);
    setStaleError(false);
    setFileErrors({});
    const metadataValid = await form.trigger();
    const parsed = metadataFormSchema.safeParse(form.getValues());
    if (!metadataValid || !parsed.success) {
      setStep("basics");
      return;
    }
    if (candidates.length > 0) {
      setStep("files");
      setGeneralError("Assign or remove every unassigned file before saving.");
      return;
    }
    if (Object.keys(clientIssues).length > 0) {
      setStep("files");
      setGeneralError("Fix the file and document issues before saving.");
      return;
    }
    const tags = parseTagsInput(parsed.data.tags);
    const github = normalizeGithubUrl(parsed.data.githubUrl);
    if (!tags.ok || !github.ok) {
      setStep("basics");
      return;
    }
    const metadata: BundleMetadata = {
      title: parsed.data.title,
      summary: parsed.data.summary,
      tags: tags.tags,
      githubUrl: github.value,
      explanationAssisted: parsed.data.explanationAssisted,
      coverAlt: parsed.data.coverAlt,
      bannerAlt: parsed.data.bannerAlt,
      retained: {
        cover: newCover ? null : (retainedCover?.id ?? null),
        banner: newBanner ? null : (retainedBanner?.id ?? null),
        figures: retainedFigures.map((figure) => figure.id),
      },
    };
    const formData = new FormData();
    formData.append("metadata", JSON.stringify(metadata));
    if (newCover) {
      formData.append(
        "cover",
        new File([newCover.file], canonicalPrimaryFilename("cover", newCover.file.name), {
          type: newCover.file.type,
        }),
      );
    }
    if (newBanner) {
      formData.append(
        "banner",
        new File([newBanner.file], canonicalPrimaryFilename("banner", newBanner.file.name), {
          type: newBanner.file.type,
        }),
      );
    }
    formData.append("explanation", new File([explanationText], "explanation.md", { type: "text/markdown" }));
    formData.append("original", new File([originalText], "original.md", { type: "text/markdown" }));
    for (const figure of newFigures) {
      formData.append("figures", figure.file);
    }
    saveMutation.mutate({
      formData,
      wasNew: !serverState,
      projectId: serverState?.id,
      version: serverState?.version,
    });
  };

  const handlePublish = () => {
    if (!serverState || isDirty || !serverState.hasDraft) {
      return;
    }
    setGeneralError(null);
    setStaleError(false);
    publishMutation.mutate({ id: serverState.id, version: serverState.version });
  };

  if (!isNew && editorQuery.isError) {
    return (
      <div>
        <ErrorState error={editorQuery.error} onRetry={() => editorQuery.refetch()} />
        <p>
          <Link to="/studio">← Your projects</Link>
        </p>
      </div>
    );
  }

  if (!isNew && !hydrated) {
    return (
      <p role="status" aria-busy="true">
        Loading project…
      </p>
    );
  }

  const saving = saveMutation.isPending;
  const publishing = publishMutation.isPending;
  const busy = saving || publishing;
  const publishDisabled =
    !serverState || isDirty || !serverState.hasDraft || busy || staleError;

  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <div className={styles.topMain}>
          <Link className={styles.backLink} to="/studio">
            ← Your projects
          </Link>
          <h1 className={styles.title}>{isNew ? "New project" : "Edit project"}</h1>
          <div className={styles.statusRow}>
            {serverState ? (
              <>
                <StatusBadge status={serverState.status} />
                <span className={styles.meta}>
                  v{serverState.version} · Updated{" "}
                  <time dateTime={serverState.updatedAt}>{formatDate(serverState.updatedAt)}</time>
                </span>
                <span className={styles.meta}>{isDirty ? "Unsaved changes" : "All changes saved"}</span>
              </>
            ) : (
              <span className={styles.meta}>
                Not saved yet. A draft save requires a complete valid bundle.
              </span>
            )}
          </div>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.saveButton}
            onClick={() => void handleSave()}
            disabled={busy}
          >
            {saving ? "Saving draft…" : "Save draft"}
          </button>
          <button
            type="button"
            className={styles.publishButton}
            onClick={handlePublish}
            disabled={publishDisabled}
            title={
              isDirty
                ? "Save the draft before publishing."
                : !serverState
                  ? "Save a draft before publishing."
                  : !serverState.hasDraft
                    ? "There is no saved draft to publish."
                    : undefined
            }
          >
            {publishing ? "Publishing…" : "Publish"}
          </button>
        </div>
      </div>

      {progress !== null ? (
        <div className={styles.progressWrap}>
          <span className={styles.progressLabel}>Upload progress</span>
          <progress
            className={styles.progress}
            max={100}
            value={progress}
            aria-label="Upload progress"
          />
          <span className={styles.meta}>{progress}%</span>
        </div>
      ) : null}

      {staleError ? (
        <div className={styles.staleAlert} role="alert">
          <p>
            This project changed elsewhere. Reload saved version. Your local edits are still in this
            page so you can copy them before reloading.
          </p>
          <button type="button" className={styles.secondaryButton} onClick={() => void reloadFromServer()}>
            Reload saved version (discards local edits)
          </button>
        </div>
      ) : null}
      {generalError ? (
        <div className={styles.alert} role="alert">
          {generalError}
        </div>
      ) : null}
      {notice ? (
        <div className={styles.notice} role="status">
          {notice}
        </div>
      ) : null}

      <ol className={styles.steps} aria-label="Editor steps">
        {STEPS.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              className={`${styles.step} ${step === item.id ? styles.stepActive : ""}`}
              aria-current={step === item.id ? "step" : undefined}
              onClick={() => setStep(item.id)}
            >
              <span className={styles.stepNumber} aria-hidden="true">
                0{index + 1}
              </span>
              {item.label}
            </button>
          </li>
        ))}
      </ol>

      {step === "basics" ? (
        <section className={styles.panel} aria-labelledby="basics-heading">
          <h2 id="basics-heading" className={styles.panelTitle}>
            Basics
          </h2>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="project-title">
                Title
              </label>
              <input
                id="project-title"
                className={styles.input}
                maxLength={100}
                aria-invalid={Boolean(errors.title)}
                aria-describedby={errors.title ? "project-title-error" : "project-title-hint"}
                {...form.register("title")}
              />
              <span id="project-title-hint" className={styles.hint}>
                3–100 characters.
              </span>
              {errors.title ? (
                <span id="project-title-error" className={styles.error} role="alert">
                  {errors.title.message}
                </span>
              ) : null}
            </div>
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <label className={styles.label} htmlFor="project-summary">
                Summary
              </label>
              <textarea
                id="project-summary"
                className={styles.textarea}
                rows={4}
                maxLength={280}
                aria-invalid={Boolean(errors.summary)}
                aria-describedby={errors.summary ? "project-summary-error" : "project-summary-hint"}
                {...form.register("summary")}
              />
              <span id="project-summary-hint" className={styles.hint}>
                {watchedValues.summary.length}/280 characters. 20–280 characters.
              </span>
              {errors.summary ? (
                <span id="project-summary-error" className={styles.error} role="alert">
                  {errors.summary.message}
                </span>
              ) : null}
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="project-tags">
                Tags
              </label>
              <input
                id="project-tags"
                className={styles.input}
                aria-invalid={Boolean(errors.tags)}
                aria-describedby={errors.tags ? "project-tags-error" : "project-tags-hint"}
                {...form.register("tags")}
              />
              <span id="project-tags-hint" className={styles.hint}>
                Comma-separated, 1–5 distinct lowercase tags (letters, digits, hyphens).
              </span>
              {errors.tags ? (
                <span id="project-tags-error" className={styles.error} role="alert">
                  {errors.tags.message}
                </span>
              ) : null}
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="project-github">
                GitHub URL (optional)
              </label>
              <input
                id="project-github"
                className={styles.input}
                type="url"
                placeholder="https://github.com/owner/repo"
                aria-invalid={Boolean(errors.githubUrl)}
                aria-describedby={errors.githubUrl ? "project-github-error" : "project-github-hint"}
                {...form.register("githubUrl")}
              />
              <span id="project-github-hint" className={styles.hint}>
                Canonical https://github.com/OWNER/REPO only. It is linked, never fetched.
              </span>
              {errors.githubUrl ? (
                <span id="project-github-error" className={styles.error} role="alert">
                  {errors.githubUrl.message}
                </span>
              ) : null}
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="cover-alt">
                Cover alt text
              </label>
              <input
                id="cover-alt"
                className={styles.input}
                maxLength={180}
                aria-invalid={Boolean(errors.coverAlt)}
                aria-describedby={errors.coverAlt ? "cover-alt-error" : undefined}
                {...form.register("coverAlt")}
              />
              {errors.coverAlt ? (
                <span id="cover-alt-error" className={styles.error} role="alert">
                  {errors.coverAlt.message}
                </span>
              ) : null}
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="banner-alt">
                Banner alt text
              </label>
              <input
                id="banner-alt"
                className={styles.input}
                maxLength={180}
                aria-invalid={Boolean(errors.bannerAlt)}
                aria-describedby={errors.bannerAlt ? "banner-alt-error" : undefined}
                {...form.register("bannerAlt")}
              />
              {errors.bannerAlt ? (
                <span id="banner-alt-error" className={styles.error} role="alert">
                  {errors.bannerAlt.message}
                </span>
              ) : null}
            </div>
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <label className={styles.checkboxRow} htmlFor="explanation-assisted">
                <input
                  id="explanation-assisted"
                  type="checkbox"
                  {...form.register("explanationAssisted")}
                />
                <span>Mark the Explanation as AI-assisted (shown on the reader only when declared)</span>
              </label>
            </div>
          </div>
        </section>
      ) : null}

      {step === "files" ? (
        <section className={styles.panel} aria-labelledby="files-heading">
          <h2 id="files-heading" className={styles.panelTitle}>
            Files
          </h2>
          {issuesFor("files").length > 0 ? (
            <div className={styles.alert} role="alert">
              {issuesFor("files").map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          ) : null}
          <div
            className={`${styles.dropZone} ${dragActive ? styles.dropZoneActive : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <div>
              <p className={styles.dropTitle}>Add individual files</p>
              <p className={styles.hint}>
                Drop a flat bundle here or choose files. back1/back2 images fill cover and banner,
                mkd1/mkd2 or md1/md2 fill the Markdown slots, and other valid images become figures.
                Folders, archives, SVG, GIF and PDFs are rejected.
              </p>
            </div>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => bulkInputRef.current?.click()}
            >
              Add files
            </button>
            <input
              ref={bulkInputRef}
              id="bulk-files-input"
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.md"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                void processIncomingFiles(files);
              }}
            />
          </div>

          {candidates.length > 0 ? (
            <section className={styles.candidateSection} aria-labelledby="candidates-heading">
              <h3 id="candidates-heading" className={styles.sectionTitle}>
                Files needing attention
              </h3>
              <p className={styles.hint}>
                These files are not part of the bundle yet. Assign each one to a slot or remove it.
              </p>
              <ul className={styles.candidateList}>
                {candidates.map((candidate) => (
                  <li key={candidate.id} className={styles.candidateItem}>
                    <div className={styles.candidateMain}>
                      <strong>{candidate.name}</strong>{" "}
                      <span className={styles.meta}>{formatBytes(candidate.byteSize)}</span>
                      {candidate.error ? (
                        <p className={styles.error} role="alert">
                          {candidate.error}
                        </p>
                      ) : null}
                    </div>
                    <div className={styles.candidateActions}>
                      <label className="sr-only" htmlFor={`assign-${candidate.id}`}>
                        Assign {candidate.name}
                      </label>
                      <select
                        id={`assign-${candidate.id}`}
                        className={styles.select}
                        value=""
                        disabled={!candidate.assignable}
                        onChange={(event) => {
                          const value = event.target.value as SlotRole;
                          if (value) {
                            void assignCandidate(candidate, value);
                          }
                        }}
                      >
                        <option value="">Assign to…</option>
                        <option value="cover">Cover image</option>
                        <option value="banner">Banner image</option>
                        <option value="explanation">Explanation Markdown</option>
                        <option value="original">Original Markdown</option>
                        <option value="figure">Figure image</option>
                      </select>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() =>
                          setCandidates((previous) =>
                            previous.filter((item) => item.id !== candidate.id),
                          )
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className={styles.slots}>
            <div className={styles.slot}>
              <h3 className={styles.slotTitle}>Cover image</h3>
              {previewCover ? (
                <img
                  className={styles.thumb}
                  src={previewCover.url}
                  alt="Cover preview"
                  width={previewCover.width}
                  height={previewCover.height}
                />
              ) : (
                <div className={styles.thumbPlaceholder}>No cover selected</div>
              )}
              {newCover ? (
                <p className={styles.slotMeta}>
                  New: {newCover.name} · {formatBytes(newCover.byteSize)} · {newCover.width}×
                  {newCover.height}
                </p>
              ) : retainedCover ? (
                <p className={styles.slotMeta}>
                  Saved crop · {formatBytes(retainedCover.byteSize)} · {retainedCover.width}×
                  {retainedCover.height}
                </p>
              ) : null}
              <div className={styles.slotButtons}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => coverInputRef.current?.click()}
                >
                  {newCover || retainedCover ? "Replace cover" : "Choose cover"}
                </button>
                <input
                  ref={coverInputRef}
                  id="cover-file-input"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleSlotFile("cover", file);
                  }}
                />
                {newCover && retainedCover ? (
                  <button type="button" className={styles.linkButton} onClick={clearNewCover}>
                    Use saved image
                  </button>
                ) : newCover ? (
                  <button type="button" className={styles.linkButton} onClick={clearNewCover}>
                    Remove new cover
                  </button>
                ) : retainedCover ? (
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setRetainedCover(null)}
                  >
                    Remove cover
                  </button>
                ) : null}
              </div>
              {issuesFor("cover").map((message) => (
                <p key={message} className={styles.error} role="alert">
                  {message}
                </p>
              ))}
            </div>

            <div className={styles.slot}>
              <h3 className={styles.slotTitle}>Banner image</h3>
              {previewBanner ? (
                <img
                  className={styles.thumbBanner}
                  src={previewBanner.url}
                  alt="Banner preview"
                  width={previewBanner.width}
                  height={previewBanner.height}
                />
              ) : (
                <div className={styles.thumbPlaceholder}>No banner selected</div>
              )}
              {newBanner ? (
                <p className={styles.slotMeta}>
                  New: {newBanner.name} · {formatBytes(newBanner.byteSize)} · {newBanner.width}×
                  {newBanner.height}
                </p>
              ) : retainedBanner ? (
                <p className={styles.slotMeta}>
                  Saved crop · {formatBytes(retainedBanner.byteSize)} · {retainedBanner.width}×
                  {retainedBanner.height}
                </p>
              ) : null}
              <div className={styles.slotButtons}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => bannerInputRef.current?.click()}
                >
                  {newBanner || retainedBanner ? "Replace banner" : "Choose banner"}
                </button>
                <input
                  ref={bannerInputRef}
                  id="banner-file-input"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleSlotFile("banner", file);
                  }}
                />
                {newBanner && retainedBanner ? (
                  <button type="button" className={styles.linkButton} onClick={clearNewBanner}>
                    Use saved image
                  </button>
                ) : newBanner ? (
                  <button type="button" className={styles.linkButton} onClick={clearNewBanner}>
                    Remove new banner
                  </button>
                ) : retainedBanner ? (
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setRetainedBanner(null)}
                  >
                    Remove banner
                  </button>
                ) : null}
              </div>
              {issuesFor("banner").map((message) => (
                <p key={message} className={styles.error} role="alert">
                  {message}
                </p>
              ))}
            </div>
          </div>

          <div className={styles.docs}>
            <div className={styles.doc}>
              <div className={styles.docHeader}>
                <h3 className={styles.slotTitle}>Explanation Markdown</h3>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => explanationInputRef.current?.click()}
                >
                  Load .md
                </button>
                <input
                  ref={explanationInputRef}
                  id="explanation-file-input"
                  type="file"
                  accept=".md"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleSlotFile("explanation", file);
                  }}
                />
              </div>
              <textarea
                id="explanation-markdown"
                className={styles.docTextarea}
                aria-label="Explanation Markdown"
                aria-invalid={issuesFor("explanation").length > 0}
                aria-describedby="explanation-markdown-help"
                value={explanationText}
                onChange={(event) => setExplanationText(event.target.value)}
                spellCheck={false}
              />
              <p id="explanation-markdown-help" className={styles.docMeta}>
                {formatBytes(byteLength(explanationText))} / 256 KiB · strict UTF-8 ·{" "}
                {explanationText.trim() ? "text present" : "empty"}
              </p>
              {issuesFor("explanation").map((message) => (
                <p key={message} className={styles.error} role="alert">
                  {message}
                </p>
              ))}
            </div>
            <div className={styles.doc}>
              <div className={styles.docHeader}>
                <h3 className={styles.slotTitle}>Original Markdown</h3>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => originalInputRef.current?.click()}
                >
                  Load .md
                </button>
                <input
                  ref={originalInputRef}
                  id="original-file-input"
                  type="file"
                  accept=".md"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleSlotFile("original", file);
                  }}
                />
              </div>
              <textarea
                id="original-markdown"
                className={styles.docTextarea}
                aria-label="Original Markdown"
                aria-invalid={issuesFor("original").length > 0}
                aria-describedby="original-markdown-help"
                value={originalText}
                onChange={(event) => setOriginalText(event.target.value)}
                spellCheck={false}
              />
              <p id="original-markdown-help" className={styles.docMeta}>
                {formatBytes(byteLength(originalText))} / 256 KiB · strict UTF-8 ·{" "}
                {originalText.trim() ? "text present" : "empty"}
              </p>
              {issuesFor("original").map((message) => (
                <p key={message} className={styles.error} role="alert">
                  {message}
                </p>
              ))}
            </div>
          </div>

          <section className={styles.figures} aria-labelledby="figures-heading">
            <div className={styles.sectionHeader}>
              <h3 id="figures-heading" className={styles.sectionTitle}>
                Figures
              </h3>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => figuresInputRef.current?.click()}
              >
                Add figures
              </button>
              <input
                ref={figuresInputRef}
                id="figures-file-input"
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  for (const file of files) {
                    void handleSlotFile("figure", file);
                  }
                }}
              />
            </div>
            <p className={styles.hint}>
              Reference figures from either document with inline syntax such as{" "}
              <code>![Temperature at four times](profiles.png)</code>. Filenames use lowercase
              letters, digits, underscores and hyphens.
            </p>
            {retainedFigures.length === 0 && newFigures.length === 0 ? (
              <p className={styles.empty}>No figures yet. Add one only if your documents reference it.</p>
            ) : (
              <ul className={styles.figureList}>
                {retainedFigures.map((figure) => (
                  <li key={figure.id} className={styles.figureItem}>
                    <img
                      className={styles.figureThumb}
                      src={figure.url}
                      alt=""
                      width={figure.width}
                      height={figure.height}
                    />
                    <div className={styles.figureInfo}>
                      <code>{figure.name}</code>
                      <p className={styles.meta}>
                        Saved · {figure.width}×{figure.height} · {formatBytes(figure.byteSize)}
                      </p>
                      {unusedFigureNames.includes(figure.name) ? (
                        <p className={styles.error}>Not used in either document.</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() =>
                        setRetainedFigures((previous) =>
                          previous.filter((item) => item.id !== figure.id),
                        )
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
                {newFigures.map((figure) => (
                  <li key={figure.id} className={styles.figureItem}>
                    <img
                      className={styles.figureThumb}
                      src={figure.url}
                      alt=""
                      width={figure.width}
                      height={figure.height}
                    />
                    <div className={styles.figureInfo}>
                      <code>{figure.name}</code>
                      <p className={styles.meta}>
                        New · {figure.width}×{figure.height} · {formatBytes(figure.byteSize)}
                      </p>
                      {unusedFigureNames.includes(figure.name) ? (
                        <p className={styles.error}>Not used in either document.</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => {
                        releasePending(figure);
                        setNewFigures((previous) =>
                          previous.filter((item) => item.id !== figure.id),
                        );
                      }}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {issuesFor("figures").map((message) => (
              <p key={message} className={styles.error} role="alert">
                {message}
              </p>
            ))}
          </section>
        </section>
      ) : null}

      {step === "preview" ? (
        <section className={styles.panel} aria-labelledby="preview-heading">
          <h2 id="preview-heading" className={styles.panelTitle}>
            Preview
          </h2>
          {isDirty ? (
            <p className={styles.warning}>
              You have unsaved changes. Preview shows your current edits; Publish uses only the last
              saved version.
            </p>
          ) : null}
          <ReaderContent
            data={previewData}
            view={previewView}
            onViewChange={setPreviewView}
            preview
          />
        </section>
      ) : null}

      <div className={styles.stepFooter}>
        <button
          type="button"
          className={styles.secondaryButton}
          disabled={step === "basics"}
          onClick={() => {
            const index = STEPS.findIndex((item) => item.id === step);
            if (index > 0) setStep(STEPS[index - 1].id);
          }}
        >
          ← Previous
        </button>
        <button
          type="button"
          className={styles.secondaryButton}
          disabled={step === "preview"}
          onClick={() => {
            const index = STEPS.findIndex((item) => item.id === step);
            if (index < STEPS.length - 1) setStep(STEPS[index + 1].id);
          }}
        >
          Next →
        </button>
      </div>

      <Modal
        open={blocker.state === "blocked"}
        title="Leave without saving?"
        onClose={() => blocker.reset?.()}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => blocker.reset?.()}
            >
              Stay and keep editing
            </button>
            <button
              type="button"
              className={styles.dangerButton}
              onClick={() => blocker.proceed?.()}
            >
              Leave and discard changes
            </button>
          </>
        }
      >
        <p className={styles.modalText}>
          You have unsaved changes. Leaving now discards the edits in this page. Save a draft first if
          you want to keep them.
        </p>
      </Modal>

      <Modal
        open={reauthOpen}
        title="Sign in again"
        onClose={() => {
          if (reauthMutation.isPending) return;
          setReauthOpen(false);
          setReauthPassword("");
          setReauthError(null);
        }}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                if (reauthMutation.isPending) return;
                setReauthOpen(false);
                setReauthPassword("");
                setReauthError(null);
              }}
              disabled={reauthMutation.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="reauth-form"
              className={styles.saveButton}
              disabled={reauthMutation.isPending}
            >
              {reauthMutation.isPending ? "Signing in…" : "Sign in"}
            </button>
          </>
        }
      >
        <p className={styles.modalText}>
          Your session expired. Your unsaved work is still in this page and stays in memory while you
          sign in again.
        </p>
        {reauthError ? (
          <p className={styles.alert} role="alert">
            {reauthError}
          </p>
        ) : null}
        <form
          id="reauth-form"
          onSubmit={(event) => {
            event.preventDefault();
            setReauthError(null);
            reauthMutation.mutate();
          }}
        >
          <div className={styles.field}>
            <label className={styles.label} htmlFor="reauth-username">
              Handle
            </label>
            <input
              id="reauth-username"
              className={styles.input}
              value={reauthUsername}
              onChange={(event) => setReauthUsername(event.target.value)}
              autoComplete="username"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="reauth-password">
              Password
            </label>
            <input
              id="reauth-password"
              className={styles.input}
              type="password"
              value={reauthPassword}
              onChange={(event) => setReauthPassword(event.target.value)}
              autoComplete="current-password"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
