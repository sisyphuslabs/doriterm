import {
  aboveBlank,
  AGENT,
  ASKED,
  CANCEL,
  cursorOf,
  detailedRows,
  DIALOG_ROWS,
  isNo,
  option,
  rowsEnd,
  rowText,
} from "./approval-claude-rows.ts";
import {
  bodyText,
  contextAbove,
  type Found,
  indent,
  lastIndex,
  type OptionRow,
  ruleAt,
  type ScreenPrompt,
} from "./approval-rows.ts";

const PLAN_QUESTION = /Would you like to proceed\?\s*$/;
const EXIT_PLAN_QUESTION = /^\s*Exit plan mode\?\s*$/;
/** The line over the plan; a small screen leaves out the second of the two. */
const PLAN_HEADING = /^\s*(?:Here is Claude's plan:|Ready to code\?)\s*$/;
const PLAN_FILE = /·\s+(\S+\.md)(?:\s+·\s+esc to cancel)?\s*$/i;
/** The rule over the whole dialog since 2.1.340; it was one of ─ before. */
const PLAN_TOP = /^\s*▔{10,}$/;
/** What a plan taller than its box ends a line with, at the box's edge: more of it stands above or below. */
const SCROLLS = /\s[↑↓]$/;
const PLAN_TYPED = /^Tell Claude what to change\b/;

/**
 * The plan between the dialog's own two ╌ rules under "Here is Claude's plan:", and the rule the dialog starts at.
 * Every rule here is drawn at the dialog's border column: the plan's own text sits inside the box's padding, so a
 * rule or a heading it draws is never taken for the dialog's.
 */
function planOf(lines: readonly string[], rule: number, border: number) {
  const close = aboveBlank(lines, rule);
  if (!ruleAt(lines[close] ?? "", border, "╌")) return { plan: [], top: rule };
  const open = lastIndex(lines, (line) => ruleAt(line, border, "╌"), close - 1);
  const heading = aboveBlank(lines, open);
  if (open === -1 || !PLAN_HEADING.test(lines[heading] ?? "") || indent(lines[heading] ?? "") !== border + 1)
    return { plan: [], top: rule };
  const top = lastIndex(lines, (line) => ruleAt(line, border, "─") || PLAN_TOP.test(line), heading);
  return { plan: lines.slice(open + 1, close), top: top === -1 ? rule : top };
}

/** Whether the plan at the bottom of the screen is taller than the box it is drawn in: what shows is not all of it. */
export function planInPart(lines: readonly string[]): boolean {
  const question = lastIndex(lines, (line) => PLAN_QUESTION.test(line));
  const rule = aboveBlank(lines, question);
  const top = lastIndex(lines, (line) => PLAN_TOP.test(line), rule);
  return question !== -1 && top !== -1 && lines.slice(top, rule).some((line) => SCROLLS.test(line));
}

/**
 * A plan's rows: a label a narrow screen wrapped is one label again; only the typed row has words of its own under it.
 */
const planRows = (lines: readonly string[]): (OptionRow & { readonly detail?: string })[] =>
  detailedRows(lines).map(({ number, cursor, label, detail }) => {
    const words = detail === undefined ? label : `${label} ${detail}`;
    const typed = PLAN_TYPED.exec(words)?.[0];
    const rest = typed === undefined ? "" : words.slice(typed.length).trim();
    return typed === undefined || rest === ""
      ? { number, cursor, label: words }
      : { number, cursor, label: typed, detail: rest };
  });

/**
 * Claude Code's plan approval in plan mode, as 2.1.311 draws it; since 2.1.340 its top rule is one of ▔ and its last line
 * ends in the cancel key:
 *
 *     ──────────────
 *      Ready to code?
 *      Here is Claude's plan:
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *      Add the users migration ...         (the plan)
 *     ╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *     ──────────────
 *      Claude has written up a plan and is ready to execute. Would you like to proceed?
 *      ❯ 1. Yes, and use auto mode
 *        2. Yes, manually approve edits
 *        3. Tell Claude what to change     (the cursor on it takes typed feedback)
 *           shift+tab to approve with this feedback
 *      ctrl+g to edit in Vim · ~/.claude/plans/<name>.md
 *
 * With no plan written it asks "Exit plan mode?" with Yes and No rows instead. So a dialog that names a plan and shows
 * none here runs past the top of the screen: it is not read, rather than shown without its plan.
 */
export function readPlan(lines: readonly string[]): Found | undefined {
  // The question opens its own dialog, right under the dialog's top rule, drawn one column left of it (the box's
  // border): the agent's own words saying "Would you like to proceed?" anywhere else on the screen are not this dialog.
  const question = lastIndex(
    lines,
    (line, index) =>
      (PLAN_QUESTION.test(line) || EXIT_PLAN_QUESTION.test(line)) &&
      ruleAt(lines[aboveBlank(lines, index)] ?? "", indent(line) - 1, "─"),
  );
  if (question === -1) return undefined;
  const below = lines.slice(question + 1, question + 1 + DIALOG_ROWS);
  const last = rowsEnd(below);
  if (last === -1) return undefined;
  const rows = planRows(below.slice(0, last + 1));
  // A narrow screen wraps the last line, and shortens the file's path in it: such a path opens nothing.
  const under = below.flatMap((line, index) => (index > last && line.trim() !== "" ? [index] : []));
  const words = under.map((index) => (below[index] ?? "").trim()).join(" ");
  const footer = PLAN_FILE.test(words) ? words : undefined;
  const footerAt = under.at(-1) ?? -1;
  const named = footer === undefined ? undefined : PLAN_FILE.exec(footer)?.[1];
  const file = named?.startsWith("…") === true ? undefined : named;
  const rule = aboveBlank(lines, question);
  const { plan, top } = planOf(lines, rule, indent(lines[question] ?? "") - 1);
  const body = bodyText(plan.map((line) => line.trimStart()));
  if (planInPart(lines) || lines.slice(top, rule).some((line) => ASKED.test(line))) return undefined;
  if (body === "" && !EXIT_PLAN_QUESTION.test(lines[question] ?? "")) return undefined;
  const asked = (lines[question] ?? "").trim();
  const options = rows.map((row) => option(row, { declines: isNo(row.label), typed: PLAN_TYPED.test(row.label) }));
  const cursor = cursorOf(rows);
  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "plan",
    asks: body === "" ? "wants to leave plan mode" : "has a plan ready",
    question: asked,
    command: body === "" ? asked : (body.split("\n")[0] ?? asked),
    body,
    context: contextAbove(lines, top, ASKED),
    files: file === undefined ? [] : [file],
    multi: false,
    options,
    cancel: CANCEL,
    ...(cursor === undefined ? {} : { cursor, typing: options.some((row) => row.id === cursor && row.typed) }),
    block: [body, asked, ...options.map(rowText), footer?.trim() ?? ""].join("\n"),
  };
  return { prompt, end: question + 1 + (footer === undefined ? last : footerAt) };
}
