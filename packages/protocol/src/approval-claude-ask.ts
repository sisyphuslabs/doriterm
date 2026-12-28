import {
  AGENT,
  ASKED,
  CANCEL,
  CHECKBOX,
  cursorOf,
  detailedRows,
  knownHints,
  option,
  rowText,
} from "./approval-claude-rows.ts";
import {
  contextAbove,
  type Found,
  indent,
  lastIndex,
  numberColumn,
  optionRow,
  type PromptOption,
  type PromptStep,
  ruleAt,
  type ScreenPrompt,
} from "./approval-rows.ts";

/** `Ask · Database` over one question; `Ask  Runtime ✔   Deploy   Submit` over several, an answered one marked. */
const TITLE = /^ {2}Ask(?: · | {2})\S/;
const FOOTER: ReadonlySet<string> = new Set([
  "↑/↓ to navigate",
  "←/→ to switch",
  "enter to select",
  "enter to submit",
  "enter to confirm",
  "space to toggle",
  "esc to cancel",
]);
/** The key that opens a typed answer in the person's own editor, whatever that is. */
const EDITOR = / · ctrl\+g to edit in \S+ · /;
/** The rows the screen had no room for: `↓ 3 more`. */
const MORE = /^\s+[↑↓] \d+ more$/;
/** What closes a list of boxes: `Submit`, or `Next` while more questions follow; the cursor can be on it. */
const CLOSES = /^ {2}(?:❯ {4}| {5})(?:Submit|Next)$/;
const ON_SUBMIT = /^ {2}❯ {4}Submit$/;
const TYPED = "Type something else";
/** A row's number, and where the text under a row starts at the least. */
const ROW_COLUMN = 4;
const LABEL_COLUMN = 7;

/** The lines from `at` up or down to the next blank one, as one text: a narrow screen wraps a title and a footer. */
function paragraph(
  lines: readonly string[],
  at: number,
  step: 1 | -1,
): { readonly end: number; readonly text: string } {
  let end = at;
  while ((lines[end + step] ?? "").trim() !== "") end += step;
  const drawn = step === 1 ? lines.slice(at, end + 1) : lines.slice(end, at + 1);
  return { end, text: drawn.map((line) => line.trim()).join(step === 1 ? "   " : " ") };
}

/** Where the dialog at the bottom of the screen stands: its rule, its first row and its footer. */
function dialogOf(lines: readonly string[]) {
  const bottom = lastIndex(lines, (line) => line.trim() !== "");
  const footer = paragraph(lines, bottom, -1);
  if (bottom === -1 || !knownHints(footer.text.replace(EDITOR, " · "), FOOTER)) return undefined;
  const top = lastIndex(lines, (line, at) => ruleAt(line, 0, "─") && TITLE.test(lines[at + 1] ?? ""), footer.end);
  if (top === -1 || lines.slice(top, bottom).some((line) => ASKED.test(line))) return undefined;
  return { top, bottom, footerAt: footer.end, title: paragraph(lines, top + 1, 1) };
}

/** Whether a line below row 1 is one this dialog draws: a row, text under one, or what closes the list. */
const isDialogs = (line: string): boolean =>
  line.trim() === "" || numberColumn(line) === ROW_COLUMN || CLOSES.test(line) || indent(line) >= LABEL_COLUMN;

/** Whether the question at the bottom of the screen left out rows it had no room for. */
export function askInPart(lines: readonly string[]): boolean {
  const dialog = dialogOf(lines);
  return dialog !== undefined && lines.slice(dialog.title.end, dialog.footerAt).some((line) => MORE.test(line));
}

/** Whether a question stands at the bottom of the screen that is not read whole. */
export function askUnread(lines: readonly string[]): boolean {
  return dialogOf(lines) !== undefined && readAsk(lines) === undefined;
}

/**
 * Claude Code's question dialog (AskUserQuestion), as 2.1.340 and 2.1.356 draw it:
 *
 *     ──────────────
 *       Ask  Runtime ✔   Checks   Submit      (one title per question; `Ask · Database` for one question)
 *
 *       Which checks should run?
 *       ❯ 1. [✔] Lint                          (`1. Bun` in a single-choice one: the number answers it)
 *                Runs the Lint check
 *         2. [ ] Types
 *         3. [ ] Type something else           (the cursor on it takes typed text)
 *            Submit                            (`Next` while another question follows)
 *
 *       ↑/↓ to navigate · space to toggle · esc to cancel
 *
 * Several questions end in a review of the answers, over the rows Submit answers and Cancel. One question with boxes has
 * none: Enter on its Submit row sends the answer, so that row is reached first and Enter pressed only once the screen
 * shows the boxes as chosen (`confirm`).
 *
 * It is read from the bottom up, and only when every line of it is one of these: the question, its rows' words and the
 * answers under review are the agent's own, and they are always drawn further in than the dialog's rule.
 */
export function readAsk(lines: readonly string[]): Found | undefined {
  const dialog = dialogOf(lines);
  if (dialog === undefined) return undefined;
  const { top, bottom, footerAt, title } = dialog;
  const first = lastIndex(
    lines,
    (line) => optionRow(line)?.number === "1" && numberColumn(line) === ROW_COLUMN,
    footerAt - 1,
  );
  if (first <= title.end) return undefined;
  const drawn = lines.slice(first, footerAt);
  if (!drawn.every(isDialogs)) return undefined;
  const rows = detailedRows(
    drawn.filter((line) => !CLOSES.test(line)),
    false,
  );
  const above = lines
    .slice(title.end + 1, first)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const tabs = /^Ask {2}/.test(title.text) ? title.text.slice(5).split(/\s{2,}/) : [];
  const review = tabs.length > 0 && rows.map((row) => row.label).join("\n") === "Submit answers\nCancel";
  const boxes = rows.map((row) => CHECKBOX.exec(row.label));
  const multi = boxes.some((box) => box !== null);
  const labels = rows.map((row, index) => boxes[index]?.[2] ?? row.label);
  // Every question ends in the row for the person's own words: without it, rows are missing.
  if (above.length === 0 || (!review && labels.at(-1) !== TYPED)) return undefined;
  if (multi !== drawn.some((line) => CLOSES.test(line)) || (multi && boxes.includes(null))) return undefined;
  // Own words already in the answer are not on the card, so such a question is answered in the terminal.
  if (!review && (boxes.at(-1)?.[1] ?? " ") !== " ") return undefined;
  const options = rows.flatMap((row, index): PromptOption[] => {
    const label = labels[index] ?? row.label;
    const typed = !review && index === rows.length - 1;
    // A box's typed text cannot be checked from outside, so that row is not offered.
    if (typed && multi) return [];
    const box = boxes[index] ?? null;
    return [
      option(
        { ...row, label },
        { declines: review && label === "Cancel", typed, ...(box === null ? {} : { checked: box[1] !== " " }) },
      ),
    ];
  });
  const question = review ? "" : above.join(" ");
  const body = review ? above.join("\n") : "";
  const cursor = cursorOf(rows);
  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "question",
    asks: review ? "asks to submit your answers" : "asks a question",
    question,
    command: review ? "Submit answers" : question,
    body,
    context: contextAbove(lines, top, ASKED),
    files: [],
    multi,
    options,
    ...(multi ? { submit: "right" } : {}),
    ...(multi && tabs.length === 0 ? { confirm: "enter", ready: drawn.some((line) => ON_SUBMIT.test(line)) } : {}),
    cancel: CANCEL,
    ...stepOf(tabs, review),
    ...(cursor === undefined ? {} : { cursor, typing: options.some((row) => row.id === cursor && row.typed) }),
    block: [title.text, question, body, ...options.map(rowText)].join("\n"),
  };
  return { prompt, end: bottom };
}

/** The questions in order, Submit last, and which one is up: the first not yet answered, or Submit under review. */
function stepOf(tabs: readonly string[], review: boolean): { readonly step?: PromptStep } {
  if (tabs.length < 2) return {};
  const open = tabs.findIndex((tab) => !tab.endsWith("✔"));
  return {
    step: {
      index: review ? tabs.length : open + 1,
      count: tabs.length,
      titles: tabs.map((tab) => tab.replace(/\s*✔$/, "")),
    },
  };
}
