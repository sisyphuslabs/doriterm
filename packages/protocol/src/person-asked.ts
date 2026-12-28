import type { Terminal } from "./__generated__/hc-api.ts";
import { askUnread } from "./approval-claude-ask.ts";
import { lastIndex, optionRow } from "./approval-rows.ts";
import { drawnInPart, readAnyPrompts, readScreenPrompt } from "./approval-screen.ts";
import { signInShown } from "./approval-sign-in.ts";

/** A line the cursor of an agent's menu or input is drawn on. */
const CURSOR = /^\s*[❯›]/;
/** The states in which a program does not wait; any other word counts as waiting. */
const RESTS: ReadonlySet<string> = new Set(["idle", "working", "done", "error"]);

/**
 * Whether what stands in a terminal is for a person to answer, so that nothing is typed there for them: a permission, a
 * plan, a sign-in, or anything that cannot be told from one.
 *
 * The screen decides. What an agent says of itself never lets keys through: an agent that waits passes only while its
 * own reader finds a whole question to choose from on the screen, and it does not call it something else. An agent without
 * a reader that waits is for a person. One that says it does not wait is still for a person while a sign-in, a question
 * that is not read whole or a menu is up there: the lowest cursor on the screen is on a numbered row.
 */
export function personAsked({ status }: Pick<Terminal, "status">, screen: string): boolean {
  if (signInShown(screen) || readAnyPrompts(screen).some((prompt) => prompt.kind !== "question")) return true;
  const waits = status != null && !RESTS.has(status.state);
  const named = !waits || status.kind === undefined || status.kind === "question";
  if (named && readScreenPrompt(status?.app ?? "", screen)?.kind === "question") return false;
  const lines = screen.split("\n");
  if (waits || drawnInPart("claude-code", screen) || askUnread(lines)) return true;
  return optionRow(lines[lastIndex(lines, (line) => CURSOR.test(line))] ?? "") !== undefined;
}
