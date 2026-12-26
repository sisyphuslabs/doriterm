import {
  bodyText,
  contextAbove,
  type Found,
  indent,
  lastIndex,
  liveDialog,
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
const QUESTION_FOOTER =
  /^(?:esc (?:to )?discard|space (?:to )?toggle|enter (?:to )?submit(?: all)?|↑\/↓ navigate)(?:\s*·\s*.+)?$/i;
const WRITE_IN = /^(?:write-in|other)(?:\.\.\.|…)?$/i;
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

  const options: PromptOption[] = [];
  let cursor: string | undefined;
  let labelColumn = -1;
  let end = headerAt;
  let typing = false;
  let footer = "";
  for (let at = headerAt + 1; at <= bottom; at++) {
    const line = lines[at] ?? "";
    if (line.trim() === "") continue;
    const last = options.at(-1);
    if (last !== undefined && at === bottom && QUESTION_FOOTER.test(line.trim())) {
      footer = line.trim();
      end = at;
      break;
    }
    if (typing) return undefined;
    if (last?.typed && cursor === last.id && line.trim() === "Your answer:") {
      typing = true;
      end = at;
      continue;
    }
    if (last !== undefined && at !== end + 1) return undefined;
    const row = optionRow(line);
    const box = CHECKBOX_ROW.exec(row?.label ?? line);
    if (row === undefined && box === null) {
      if (last === undefined && isRule(line)) continue;
      if (last === undefined || last.typed || indent(line) !== labelColumn || isRule(line)) return undefined;
      options[options.length - 1] = { ...last, label: last.label + " " + line.trim() };
      end = at;
      continue;
    }
    const id = String(options.length + 1);
    if (row !== undefined && row.number !== id) return undefined;
    if (row?.cursor || box?.[1] !== undefined) {
      if (cursor !== undefined) return undefined;
      cursor = id;
    }
    const label = box?.[3]?.trim() ?? row?.label;
    if (!label) return undefined;
    const typed = box === null && WRITE_IN.test(label);
    if (last?.typed) return undefined;
    if (last && !typed && (last.checked !== undefined) !== (box !== null)) return undefined;
    if (last && box && (last.keys.length === 0) !== (row === undefined)) return undefined;
    options.push({
      id,
      label,
      keys: row === undefined ? [] : [id],
      open: row === undefined ? ["space"] : [],
      declines: false,
      typed,
      ...(box === null ? {} : { checked: box[2]?.toLowerCase() === "x" }),
    });
    labelColumn = line.length - label.length;
    end = at;
  }
  if (options.length === 0 || (!hasInlineDiscard && footer === "")) return undefined;
  const multi = options[0]?.checked !== undefined;
  const index = Number(match[1]);
  const count = Number(match[2]);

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
    ...(typing ? { typing } : {}),
    cancel: { key: "esc", label: "Discard" },
    ...(count >= 2 ? { step: { index, count, titles: [] } } : {}),
    ...(cursor === undefined ? {} : { cursor }),
    block: [
      `Question ${index}/${count}: ${question}`,
      ...options.map((opt) =>
        opt.checked !== undefined ? `[${opt.checked ? "x" : " "}] ${opt.label}` : `${opt.id}. ${opt.label}`,
      ),
      ...(typing ? ["Your answer:"] : []),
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
