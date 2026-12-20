import { useState } from "react";
import { PrismLight as SyntaxHighlighter } from "react-syntax-highlighter";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import c from "react-syntax-highlighter/dist/esm/languages/prism/c";
import cpp from "react-syntax-highlighter/dist/esm/languages/prism/cpp";
import java from "react-syntax-highlighter/dist/esm/languages/prism/java";
import javascript from "react-syntax-highlighter/dist/esm/languages/prism/javascript";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import python from "react-syntax-highlighter/dist/esm/languages/prism/python";
import rust from "react-syntax-highlighter/dist/esm/languages/prism/rust";
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql";
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript";
import { oneDark, oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";
import { copyText } from "../lib/clipboard";
import { useResolvedTheme } from "../theme/ThemeContext";
import styles from "./CodeBlock.module.css";

SyntaxHighlighter.registerLanguage("python", python);
SyntaxHighlighter.registerLanguage("c", c);
SyntaxHighlighter.registerLanguage("cpp", cpp);
SyntaxHighlighter.registerLanguage("rust", rust);
SyntaxHighlighter.registerLanguage("java", java);
SyntaxHighlighter.registerLanguage("javascript", javascript);
SyntaxHighlighter.registerLanguage("typescript", typescript);
SyntaxHighlighter.registerLanguage("sql", sql);
SyntaxHighlighter.registerLanguage("bash", bash);
SyntaxHighlighter.registerLanguage("json", json);

const LANGUAGE_ALIASES: Record<string, string> = {
  py: "python",
  python: "python",
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  rust: "rust",
  java: "java",
  js: "javascript",
  javascript: "javascript",
  ts: "typescript",
  typescript: "typescript",
  sql: "sql",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  json: "json",
};

const LANGUAGE_LABELS: Record<string, string> = {
  python: "Python",
  c: "C",
  cpp: "C++",
  rust: "Rust",
  java: "Java",
  javascript: "JavaScript",
  typescript: "TypeScript",
  sql: "SQL",
  bash: "Bash",
  json: "JSON",
};

export function resolveLanguage(raw: string | undefined): {
  id: string | null;
  label: string;
} {
  if (!raw) {
    return { id: null, label: "Plain text" };
  }
  const canonical = LANGUAGE_ALIASES[raw.toLowerCase()];
  if (!canonical) {
    return { id: null, label: "Plain text" };
  }
  return { id: canonical, label: LANGUAGE_LABELS[canonical] };
}

export function CodeBlock({ code, language }: { code: string; language?: string }) {
  const resolved = resolveLanguage(language);
  const resolvedTheme = useResolvedTheme();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");

  return (
    <div className={styles.block}>
      <div className={styles.header}>
        <span className={styles.label}>{resolved.label}</span>
        <button
          type="button"
          className={styles.copy}
          onClick={async () => {
            const ok = await copyText(code);
            setCopied(ok ? "copied" : "failed");
            window.setTimeout(() => setCopied("idle"), 1800);
          }}
        >
          {copied === "copied" ? "Copied" : copied === "failed" ? "Select code to copy" : "Copy code"}
        </button>
      </div>
      <div className={styles.scroll} tabIndex={0} aria-label={`${resolved.label} code sample`}>
        <SyntaxHighlighter
          language={resolved.id ?? "text"}
          style={resolvedTheme === "dark" ? oneDark : oneLight}
          customStyle={{
            margin: 0,
            padding: "16px",
            background: "transparent",
            fontSize: "0.82rem",
            lineHeight: 1.6,
          }}
          codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
        >
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

