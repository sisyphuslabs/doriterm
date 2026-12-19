import {
  bodyText,
  contextAbove,
  type Found,
  lastIndex,
  liveDialog,
  type OptionRow,
  optionRow,
  optionRows,
  type PromptOption,
  type ScreenPrompt,
} from "./approval-rows.ts";

const AGENT = "Antigravity";
/** The person's own message in the transcript: where the agent's lines above a dialog start. */
const ASKED = /^>\s+\S/;

const PERMISSION_QUESTION =
  /^\s*(?:Run this command\?|Accept this file edit\?|Allow access to this file\?|Allow access to this URL\?|Allow calling this tool\?|Do you want to proceed\?|Requesting permission for:.+)$/;
const PERMISSION_FOOTER =
  /(?:\bnavigate\s*·.*(?:select|confirm)\b|\by\/enter\s+confirm\s*·\s*n\/esc\s+cancel\b|\besc disabled during file edits\b)/i;
const FILE_LINE = /^(?:Edit|File):\s*(.+)$/;

const QUESTION_HEADER = /^\s*Question (\d+)\/(\d+):\s*(.+)$/;
const INLINE_DISCARD = /\s*·\s*esc to discard\s*$/i;
const QUESTION_FOOTER = /\b(?:esc to discard|space to toggle|enter to submit)\b/i;
const CHECKBOX_ROW = /^\s*([❯›>]\s*)?\[([ xX])\]\s+(.+)$/;

const isRule = (line: string) => /^\s*[─━╌]{10,}\s*$/.test(line);
const isDecline = (label: string) => /^no\b/i.test(label.trim());

function permissionAsks(question: string): string {
  if (/^Run this command\?$/i.test(question)) return "wants to run";
  if (/^Accept this file edit\?$/i.test(question)) return "wants to edit";
  if (/^Allow access to this file\?$/i.test(question)) return "wants file access";
  if (/^Allow access to this URL\?$/i.test(question)) return "wants URL access";
  if (/^Allow calling this tool\?$/i.test(question)) return "wants to call a tool";
  return "asks for permission";
}

function permissionCancel(footer: string): { readonly key: string; readonly label: string } | undefined {
  if (/esc disabled/i.test(footer)) return undefined;
  if (/\besc\s+dismiss\b/i.test(footer)) return { key: "esc", label: "Dismiss" };
  if (/\besc\s+deny\b/i.test(footer)) return { key: "esc", label: "Deny" };
  return { key: "esc", label: "Cancel" };
}

/**
 * Antigravity CLI's tool confirmation dialog, drawn at the bottom of the screen when a command, file edit, URL, or
 * tool call requires explicit approval.
 *
 * Numbered options (`1. Yes, allow once`, `2. Yes, allow for this conversation`, `3. No, deny access`) are directly
 * selectable by their number keys; Esc dismisses/denies unless disabled during file edits.
 */
function readPermission(lines: readonly string[]): Found | undefined {
  const questionAt = lastIndex(lines, (line) => PERMISSION_QUESTION.test(line));
  if (questionAt === -1) return undefined;
  const below = lines.slice(questionAt + 1, questionAt + 20);
  const footerRel = below.findIndex((line) => PERMISSION_FOOTER.test(line));
  if (footerRel === -1) return undefined;
  const rows = optionRows(below.slice(0, footerRel));
  if (rows.length === 0 || !rows.every((row, index) => row.number === String(index + 1))) return undefined;

  const end = questionAt + 1 + footerRel;
  if (end <= questionAt) return undefined;

  const topRule = lastIndex(lines, (line) => isRule(line), questionAt - 1);
  const previewStart = topRule === -1 ? Math.max(0, questionAt - 6) : topRule + 1;
  const preview = lines
    .slice(previewStart, questionAt)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !isRule(line));
  const asked = (lines[questionAt] ?? "").trim();
  const files = preview
    .map((line) => FILE_LINE.exec(line)?.[1]?.trim())
    .filter((file): file is string => file !== undefined && file !== "");
  const command = files[0] ?? preview.at(-1) ?? asked;
  const footer = (below[footerRel] ?? "").trim();
  const cancel = permissionCancel(footer);
  const cursor = rows.find((row) => row.cursor)?.number;

  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "permission",
    asks: permissionAsks(asked),
    question: asked,
    command,
    body: bodyText(preview),
    context: contextAbove(lines, topRule === -1 ? previewStart : topRule, ASKED),
    files,
    multi: false,
    options: rows.map((row): PromptOption => ({
      id: row.number,
      label: row.label,
      keys: [row.number],
      open: [],
      declines: isDecline(row.label),
      typed: false,
    })),
    ...(cancel === undefined ? {} : { cancel }),
    ...(cursor === undefined ? {} : { cursor }),
    block: [...preview, asked, ...rows.map((row) => `${row.number}. ${row.label}`), footer]
      .filter((line) => line !== "")
      .join("\n"),
  };
  return { prompt, end };
}

/**
 * Antigravity CLI's AskQuestion dialog (`Question 1/2: ... · esc to discard`), supporting single-select numbered rows
 * and multi-select checkbox (`[ ]` / `[x]`) rows.
 */
function readQuestion(lines: readonly string[]): Found | undefined {
  const bottom = lastIndex(lines, (line) => line.trim() !== "");
  if (bottom === -1) return undefined;
  const headerAt = lastIndex(lines, (line) => QUESTION_HEADER.test(line), bottom);
  if (headerAt === -1) return undefined;
  const match = QUESTION_HEADER.exec(lines[headerAt] ?? "");
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return undefined;

  const rawTitle = match[3].trim();
  const hasInlineDiscard = INLINE_DISCARD.test(rawTitle);
  const question = rawTitle.replace(INLINE_DISCARD, "").trim();
  if (question === "") return undefined;

  const below = lines.slice(headerAt + 1, Math.min(lines.length, headerAt + 24));
  const footerRel = below.findIndex((line) => QUESTION_FOOTER.test(line));
  if (!hasInlineDiscard && footerRel === -1) return undefined;

  const optionSlice = footerRel === -1 ? below : below.slice(0, footerRel);
  const checkboxes: { hit: RegExpExecArray; offset: number }[] = [];
  for (let offset = 0; offset < optionSlice.length; offset += 1) {
    const line = optionSlice[offset] ?? "";
    const hit = CHECKBOX_ROW.exec(line);
    if (hit !== null) checkboxes.push({ hit, offset });
    else if (checkboxes.length > 0 && line.trim() === "") break;
    else if (checkboxes.length > 0) break;
  }
  const multi = checkboxes.length > 0;

  let options: PromptOption[];
  let cursor: string | undefined;
  let lastOptionRel = -1;
  if (multi) {
    options = checkboxes.map(({ hit }, index): PromptOption => {
      const id = String(index + 1);
      if (hit[1] !== undefined) cursor = id;
      return {
        id,
        label: (hit[3] ?? "").trim(),
        keys: [],
        open: [],
        declines: false,
        typed: false,
        checked: (hit[2] ?? "").toLowerCase() === "x",
      };
    });
    lastOptionRel = checkboxes.at(-1)?.offset ?? -1;
  } else {
    const rows: OptionRow[] = [];
    for (let offset = 0; offset < optionSlice.length; offset += 1) {
      const line = optionSlice[offset] ?? "";
      const row = optionRow(line);
      const last = rows.at(-1);
      if (row !== undefined) {
        rows.push(row);
        lastOptionRel = offset;
      } else if (last !== undefined && line.trim() === "") {
        break;
      } else if (last !== undefined) {
        rows[rows.length - 1] = { ...last, label: `${last.label} ${line.trim()}` };
        lastOptionRel = offset;
      } else if (line.trim() !== "") {
        return undefined;
      }
    }
    if (rows.length === 0 || !rows.every((row, index) => row.number === String(index + 1))) return undefined;
    cursor = rows.find((row) => row.cursor)?.number;
    options = rows.map((row): PromptOption => ({
      id: row.number,
      label: row.label,
      keys: [row.number],
      open: [],
      declines: false,
      typed: /^write-in\b|^other\b/i.test(row.label),
    }));
  }
  if (options.length === 0 || lastOptionRel === -1) return undefined;
  if (footerRel !== -1 && below.slice(lastOptionRel + 1, footerRel).some((line) => line.trim() !== "")) {
    return undefined;
  }

  const end = footerRel === -1 ? headerAt + 1 + lastOptionRel : headerAt + 1 + footerRel;
  if (end <= headerAt) return undefined;

  const index = Number(match[1]);
  const count = Number(match[2]);
  const footer = footerRel === -1 ? "" : (below[footerRel] ?? "").trim();

  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "question",
    asks: "asks a question",
    question,
    command: question,
    body: "",
    context: contextAbove(lines, headerAt, ASKED),
    files: [],
    multi,
    options,
    ...(multi ? { submit: "enter" } : {}),
    cancel: { key: "esc", label: "Discard" },
    ...(count >= 2 ? { step: { index, count, titles: [] } } : {}),
    ...(cursor === undefined ? {} : { cursor }),
    block: [
      `Question ${index}/${count}: ${question}`,
      ...options.map((opt) => (multi ? `[${opt.checked ? "x" : " "}] ${opt.label}` : `${opt.id}. ${opt.label}`)),
      footer,
    ]
      .filter((line) => line !== "")
      .join("\n"),
  };
  return { prompt, end };
}

/**
 * Whichever interactive dialog Antigravity CLI drew at the bottom of the screen. When an idle composer or regular
 * output sits below an older dialog, `liveDialog` ensures nothing above it is mistaken for an active prompt.
 */
export function readAntigravityPrompt(lines: readonly string[]): ScreenPrompt | undefined {
  return liveDialog(lines, [readQuestion(lines), readPermission(lines)]);
}
