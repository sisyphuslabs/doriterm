import { readAsk } from "./approval-claude-ask.ts";
import { readPlan } from "./approval-claude-plan.ts";
import { readQuestion } from "./approval-claude-question.ts";
import {
  AGENT,
  ASKED,
  CANCEL,
  cursorOf,
  cutAtTop,
  DIALOG_ROWS,
  isNo,
  option,
  permissionFooter,
} from "./approval-claude-rows.ts";
import {
  bodyText,
  contextAbove,
  type Found,
  indent,
  lastIndex,
  liveDialog,
  numberColumn,
  optionRow,
  type OptionRow,
  optionRows,
  ruleAt,
  type ScreenPrompt,
} from "./approval-rows.ts";

const TIP = /^\s*Tip:/;
/** The bar 2.1.356 draws before each line of a command of several lines. */
const COMMAND_BAR = /^\s*│(?: |$)/;
const PERMISSION_QUESTION = /^\s*Do you want to \S/;

/** Where the question that starts at `at` ends, wrapped onto lines of its own indent or not; -1 when it has no end. */
function questionEnd(lines: readonly string[], at: number): number {
  const column = indent(lines[at] ?? "");
  const end = lines.findIndex((line, index) => index >= at && line.endsWith("?"));
  return end !== -1 && lines.slice(at, end + 1).every((line) => line !== "" && indent(line) === column) ? end : -1;
}

/**
 * A permission dialog's rows, from below its question to its footer: numbered from 1, each wrapped line indented past its
 * number, and nothing after them but blank lines. Anything else there is unknown, so none of it is read.
 */
function permissionRows(lines: readonly string[]): OptionRow[] {
  const first = lines.findIndex((line) => line.trim() !== "");
  const column = numberColumn(lines[first] ?? "");
  const blank = lines.findIndex((line, index) => index > first && line.trim() === "");
  const end = blank === -1 ? lines.length : blank;
  const drawn = lines.slice(first, end);
  const known =
    lines.slice(end).every((line) => line.trim() === "") &&
    drawn.every((line) => (optionRow(line) === undefined ? indent(line) > column : numberColumn(line) >= column));
  const rows = known && first !== -1 ? optionRows(drawn) : [];
  return rows.every((row, index) => row.number === String(index + 1)) ? rows : [];
}

/**
 * Claude Code's permission dialog, as 2.1.306 to 2.1.356 draw it under hc:
 *
 *     ──────────────
 *      Bash command                         Edit file / Create file
 *      Tip: ...                  (sometimes) notes.md                  (the file)
 *      Create the probe file     (the tool's description)
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *      touch probe-a.txt                    the diff, or the new file's text
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *      Do you want to proceed?              Do you want to make this edit to notes.md?
 *      ❯ 1. Yes
 *        2. Yes, and always allow ...
 *        3. No
 *      Esc to cancel · Tab to amend         (three forms so far: `permissionFooter`)
 *
 * Each row's number picks it wherever the cursor sits (Enter would confirm the cursor's row); Esc is the dialog's cancel.
 * The dialog's rules are its box's border, one column left of its question; the command, diff or file between them
 * sits inside the box's padding, so a rule it draws is never one of the dialog's own.
 */
function readPermission(lines: readonly string[]): Found | undefined {
  const question = lastIndex(lines, (line) => PERMISSION_QUESTION.test(line));
  const asks = question === -1 ? -1 : questionEnd(lines, question);
  if (asks === -1) return undefined;
  const below = lines.slice(asks + 1, asks + 1 + DIALOG_ROWS);
  const footerAt = below.findIndex((line) => permissionFooter(line));
  if (footerAt === -1) return undefined;
  const rows = permissionRows(below.slice(0, footerAt));
  if (rows.length === 0) return undefined;

  const border = indent(lines[question] ?? "") - 1;
  const top = lastIndex(lines, (line) => ruleAt(line, border, "─"), question);
  if (top === -1) return undefined;
  const body = lines.slice(top + 1, question);
  // The person's own message stands above a dialog: with one in between, the rule is another dialog's.
  if (body.some((line) => ASKED.test(line))) return undefined;
  const ownRule = (line: string) => ruleAt(line, border, "╌");
  const header = body.find((line) => line.trim() !== "" && !TIP.test(line) && !ownRule(line))?.trim() ?? "";
  const rules = body.flatMap((line, index) => (ownRule(line) ? [index] : []));
  const framed = rules.length >= 2 ? body.slice((rules[0] ?? 0) + 1, rules.at(-1)) : [];
  const barred = framed.every((line) => COMMAND_BAR.test(line));
  const between = barred ? framed.map((line) => line.replace(COMMAND_BAR, "")) : framed;
  const asked = lines
    .slice(question, asks + 1)
    .map((line) => line.trim())
    .join(" ");
  const shown = between
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");
  const edit = /^(Edit|Create) file$/.exec(header);
  const description = body
    .slice(0, rules[0] ?? body.length)
    .filter((line) => line.trim() !== "" && !TIP.test(line))
    .slice(1);
  // The file's path, on one line or wrapped onto several.
  const path = description.map((line) => line.trim()).join("");
  const file = edit === null || path === "" ? undefined : path;
  const command = file ?? (shown === "" ? asked.replace(/^Do you want to /, "") : shown);
  if (command === "") return undefined;

  const block = [
    ...body.filter((line) => !TIP.test(line)).map((line) => line.trim()),
    asked,
    ...rows.map((row) => `${row.number}. ${row.label}`),
    below[footerAt]?.trim() ?? "",
  ].join("\n");
  const cursor = cursorOf(rows);
  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "permission",
    asks: /^Bash\b/.test(header)
      ? "wants to run"
      : edit?.[1] === "Edit"
        ? "wants to edit"
        : edit?.[1] === "Create"
          ? "wants to create"
          : "asks for permission",
    question: asked,
    command,
    body: bodyText(file === undefined ? description.map((line) => line.trim()) : between),
    context: contextAbove(lines, top, ASKED),
    files: file === undefined ? [] : [file],
    multi: false,
    options: rows.map((row) => option(row, { declines: isNo(row.label) })),
    cancel: CANCEL,
    ...(cursor === undefined ? {} : { cursor }),
    block,
  };
  return { prompt, end: asks + 1 + footerAt };
}

/**
 * Whichever of Claude Code's dialogs is up: the one drawn at the bottom of the screen. A line of the agent's own text
 * above it, or text inside its body, that looks like another dialog never stands for it, whatever kind it reads as. One
 * whose top the agent left out is read as nothing: what stands above it on the screen is not its beginning.
 */
export function readClaudePrompt(lines: readonly string[]): ScreenPrompt | undefined {
  if (cutAtTop(lines)) return undefined;
  return liveDialog(lines, [readQuestion(lines), readAsk(lines), readPlan(lines), readPermission(lines)]);
}
