import { EXTENSION_TO_FILE_FORMAT } from "@pierre/diffs";

/** How a text file ends its lines: the first break decides, as editors report it. */
export function lineEnding(text: string): "LF" | "CRLF" | "CR" {
  const at = text.search(/\r\n|\r|\n/);
  if (at < 0 || text[at] === "\n") return "LF";
  return text[at + 1] === "\n" ? "CRLF" : "CR";
}

/** Lines as an editor numbers them: a final line break does not start another. */
export const lineCount = (text: string): number =>
  text === "" ? 0 : text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length;

const NAMES: Readonly<Record<string, string>> = {
  typescript: "TypeScript",
  tsx: "TSX",
  javascript: "JavaScript",
  jsx: "JSX",
  json: "JSON",
  jsonc: "JSON",
  markdown: "Markdown",
  shellscript: "Shell",
  bash: "Shell",
  zsh: "Shell",
  python: "Python",
  rust: "Rust",
  go: "Go",
  html: "HTML",
  css: "CSS",
  yaml: "YAML",
  toml: "TOML",
  sql: "SQL",
  text: "Plain text",
};

/** The language a viewer footer names for a file, from the grammar Pierre picks by its extension. */
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const format = dot <= 0 ? undefined : EXTENSION_TO_FILE_FORMAT[name.slice(dot + 1)];
  if (format === undefined) return NAMES["text"] ?? "Plain text";
  return NAMES[format] ?? format.charAt(0).toUpperCase() + format.slice(1);
}

export type MarkdownFacts = {
  readonly lines: number;
  readonly words: number;
  readonly headings: number;
  readonly tables: number;
  readonly codeBlocks: number;
};

/** What a Markdown footer counts, read from the source: prose words outside fences, ATX headings, tables, fences. */
export function markdownFacts(text: string): MarkdownFacts {
  let headings = 0;
  let tables = 0;
  let codeBlocks = 0;
  let words = 0;
  let fenced = false;
  let inTable = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      if (!fenced) codeBlocks += 1;
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (/^\s{0,3}#{1,6}\s/.test(line)) headings += 1;
    const row = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line);
    if (row && !inTable) tables += 1;
    inTable = row || (inTable && line.includes("|"));
    words += line.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  }
  return { lines: lineCount(text), words, headings, tables, codeBlocks };
}
