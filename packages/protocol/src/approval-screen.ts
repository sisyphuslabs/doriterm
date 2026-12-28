import { askInPart } from "./approval-claude-ask.ts";
import { planInPart } from "./approval-claude-plan.ts";
import { cutAtTop } from "./approval-claude-rows.ts";
import { readClaudePrompt } from "./approval-claude.ts";
import { readCodexPrompt } from "./approval-codex.ts";
import { optionRow, type PromptReader, type ScreenPrompt } from "./approval-rows.ts";

export type { ApprovalAnswer, PromptKind, PromptOption, PromptStep, ScreenPrompt } from "./approval-rows.ts";

/** Readers by the `app` an agent names itself in its OSC 7501 record. Another agent has no reader and no answer here. */
const READERS: Readonly<Record<string, PromptReader>> = {
  "claude-code": readClaudePrompt,
  codex: readCodexPrompt,
};

/** Whether an agent that names itself `app` has a reader here, so its prompts get a card (#192) rather than bare keys (#1527). */
export const hasPromptReader = (app: string): boolean => Object.hasOwn(READERS, app);

/** The prompt on a `terminal.read` screen, read by the parser of the agent that reported `app`. */
export function readScreenPrompt(app: string, screen: string): ScreenPrompt | undefined {
  const reader = Object.hasOwn(READERS, app) ? READERS[app] : undefined;
  return reader?.(screen.split("\n").map((line) => line.trimEnd()));
}

/** What any of the readers finds on the screen, whatever program runs there. */
export const readAnyPrompts = (screen: string): readonly ScreenPrompt[] =>
  Object.keys(READERS).flatMap((app) => readScreenPrompt(app, screen) ?? []);

/** Whether the agent drew only part of its dialog for want of rows: a bigger screen shows the rest, history does not. */
export function drawnInPart(app: string, screen: string): boolean {
  if (app !== "claude-code") return false;
  const lines = screen.split("\n").map((line) => line.trimEnd());
  return cutAtTop(lines) || askInPart(lines) || planInPart(lines);
}

/**
 * Whether `screen` may hold only the lower part of a dialog: numbered rows to choose from, of an agent that has a reader
 * here, and no dialog that reads whole. Its beginning is then above the screen, if anywhere.
 */
export const cutShort = (app: string, screen: string): boolean =>
  hasPromptReader(app) &&
  !drawnInPart(app, screen) &&
  readScreenPrompt(app, screen) === undefined &&
  screen.split("\n").some((line) => optionRow(line) !== undefined);
