import { indent, lastIndex, numberColumn, type OptionRow, optionRow, type PromptOption } from "./approval-rows.ts";

export const AGENT = "Claude Code";
export const CANCEL = { key: "esc", label: "Cancel" } as const;
/** The person's own message in the transcript: where the agent's lines above a dialog start. */
export const ASKED = /^❯ /;
export const DIALOG_TOP = /^\s*─{10,}$/;
export const CHECKBOX = /^\[(.)\]\s+(.*)$/;
export const CANCELS = /\besc to cancel\b/i;
const PERMISSION_HINTS: ReadonlySet<string> = new Set([
  "esc to cancel",
  "tab to amend",
  "ctrl+e to explain",
  "enter to confirm",
]);
/**
 * A permission dialog's last line, in every form a version of Claude Code is known to draw: "Esc to cancel · Tab to amend"
 * up to 2.1.337, "Tab to amend · Esc to cancel" in 2.1.339 and 2.1.340, "tab to amend · esc to cancel" from 2.1.341 on.
 * A line with any other word on it is not that line, and the dialog is not read: a new form is added here once its
 * screen is recorded beside the others (testing/claude-screens).
 */
export const permissionFooter = (line: string): boolean => knownHints(line, PERMISSION_HINTS);

/** Whether a dialog's last line names its cancel and nothing but `known` keys, whatever their first letter's case. */
export function knownHints(line: string, known: ReadonlySet<string>): boolean {
  const hints = line
    .trim()
    .split(" · ")
    .map((hint) => `${hint.charAt(0).toLowerCase()}${hint.slice(1)}`);
  return hints.includes("esc to cancel") && hints.every((hint) => known.has(hint));
}

/** What Claude Code draws in a dialog's lower edge when it left out the top for want of rows: "↑ 11 more lines". */
const CUT_TOP = /^\s*↑ \d+ more lines?$/;
/** Whether the agent itself left out the top of the dialog at the bottom of the screen: what is drawn is not all of it. */
export function cutAtTop(lines: readonly string[]): boolean {
  const bottom = aboveBlank(lines, lines.length);
  return [bottom, aboveBlank(lines, bottom)].some((at) => CUT_TOP.test(lines[at] ?? ""));
}
/** How far below its question line a dialog's footer can be: its option rows, wrapped or not. */
export const DIALOG_ROWS = 40;

/** The first row above `at` that is not blank, or -1. */
export const aboveBlank = (lines: readonly string[], at: number) =>
  lastIndex(lines, (line) => line.trim() !== "", at - 1);
export const isNo = (label: string) => label === "No" || label.startsWith("No,");

/** The last line of the option list that starts at the first option row in `lines` and ends at a blank line, or -1. */
export function rowsEnd(lines: readonly string[]): number {
  const first = lines.findIndex((line) => optionRow(line) !== undefined);
  if (first === -1) return -1;
  const blank = lines.findIndex((line, index) => index > first && line.trim() === "");
  return blank === -1 ? lines.length - 1 : blank - 1;
}

/**
 * A question or plan dialog's option list: each numbered row, with the lines under it indented to its label as its
 * detail. Rules and lines indented less than the label (Claude's own Submit row) are not rows; a blank line ends it.
 * A row is drawn at the first row's number column and numbered one past the row above it: a line shaped like a row
 * anywhere else (inside a row's agent-written description) is that row's detail, never a row of its own (#776).
 */
export function detailedRows(
  lines: readonly string[],
  /** A blank line ends the list (a plan's rows); a question's rows run to its footer, past a description's blank line. */
  blankEnds = true,
): (OptionRow & { readonly detail?: string })[] {
  const rows: (OptionRow & { detail?: string })[] = [];
  /** Where each row's label starts: a line under it indented at least that far is its detail. */
  const columns: number[] = [];
  const first = lines.find((line) => optionRow(line) !== undefined);
  const rowColumn = first === undefined ? -1 : numberColumn(first);
  for (const line of lines) {
    const last = rows.at(-1);
    const next = last === undefined ? 1 : Number(last.number) + 1;
    const drawn = optionRow(line);
    const row =
      drawn !== undefined && numberColumn(line) === rowColumn && Number(drawn.number) === next ? drawn : undefined;
    if (row !== undefined) {
      const box = CHECKBOX.exec(row.label);
      rows.push(row);
      columns.push(line.length - (box?.[2] ?? row.label).length);
    } else if (last !== undefined && line.trim() === "") {
      if (blankEnds) break;
    } else if (last === undefined || DIALOG_TOP.test(line) || indent(line) < (columns.at(-1) ?? 0)) continue;
    else last.detail = last.detail === undefined ? line.trim() : `${last.detail} ${line.trim()}`;
  }
  return rows;
}

export function cursorOf(rows: readonly OptionRow[]): string | undefined {
  return rows.find((row) => row.cursor)?.number;
}

export function option(row: OptionRow & { readonly detail?: string }, more: Partial<PromptOption> = {}): PromptOption {
  return {
    id: row.number,
    label: row.label,
    ...(row.detail === undefined ? {} : { detail: row.detail }),
    keys: [row.number],
    open: [],
    declines: false,
    typed: false,
    ...more,
  };
}

export const rowText = (entry: PromptOption) =>
  [
    `${entry.id}. ${entry.checked === undefined ? "" : entry.checked ? "[x] " : "[ ] "}${entry.label}`,
    ...(entry.detail === undefined ? [] : [entry.detail]),
  ].join("\n");
