import { ruleAt } from "./approval-rows.ts";

/** Codex heads each page of its sign-in with this, and nothing else. */
const CODEX = /^ {2}Welcome to Codex, OpenAI's/;
/** Codex's input line, once it is signed in. */
const CODEX_INPUT = /^›(?: |$)/;
/** Claude Code's sign-in is a dialog of this title under a rule. */
const CLAUDE_TITLE = /^ {2}Login$/;
/** What a page of it asks for: a screen too small for the title shows this alone, its input on the same line or below. */
const CLAUDE_ASKS = /^ {0,2}(?:Select login method:|How do you want to sign in\?|Paste code here if prompted)(?:$| *>)/;

/** Whether Claude Code or Codex shows a page of its sign-in: a choice of the way in, a link, or a place for a code or key. */
export function signInShown(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  const codex = lines.findLastIndex((line) => CODEX.test(line));
  if (codex !== -1 && !lines.slice(codex).some((line) => CODEX_INPUT.test(line))) return true;
  return lines.some(
    (line, at) => (CLAUDE_TITLE.test(line) && ruleAt(lines[at - 1] ?? "", 0, "▔")) || CLAUDE_ASKS.test(line),
  );
}
