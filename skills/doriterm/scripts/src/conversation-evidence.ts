// What names the conversation an agent's terminal is in, per agent, and how to read it (#5510).
// Each source was watched through /new, /clear and /resume inside one process (claude 2.1.358,
// codex 0.179.0, omo 5.1.195):
//   claude  ~/.claude/sessions/<pid>.json, rewritten as it switches. Once a session went to its
//           agents view (`parkedJobId`) the file no longer follows what the terminal shows.
//   omo     session-holders/<id>/<pid>.json beside its session files. A switch passes through no
//           holder or two, never through one that is wrong.
//   codex   nothing by default: one daemon holds the threads of every codex. Started with the
//           title item `thread-id` it shows the id, cut short; its lock file has the whole id.
import { count, parseJson, rawOf, text, type Raw } from "./json.ts";

export type NamedAgent = "claude" | "codex" | "omo";

export const isNamedAgent = (kind: string | null): kind is NamedAgent =>
  kind === "claude" || kind === "codex" || kind === "omo";

/** The conversation's id, or why nobody can tell. */
export type Verdict = { readonly id: string } | { readonly reason: string };

/** One file an agent keeps about a process: that process's age, the file's path, what it holds. */
type Entry = { readonly ageSeconds: number; readonly path: string; readonly holds: Raw };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
// Codex cuts a title item at 32 characters and ends it in "..."; what is left of the id is unique.
const TITLE = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{5,12})(?:\.\.\.)?$/;

export const CODEX_TITLE = `codex -c 'tui.terminal_title=["thread-id"]'`;

/** The thread id codex shows as its title, as far as it shows it. */
export const shownThread = (title: string | undefined): string | undefined =>
  TITLE.exec(title ?? "")?.[1];

/**
 * Reads, on the terminal's machine, `date` and then one line per file: age, path, content. Only a
 * process in the terminal's foreground group counts, so an agent started as a tool is not read.
 */
export const EVIDENCE_SCRIPT = `date +%s || exit 1
tell() { [ -f "$2" ] && printf '%s\\t%s\\t%s\\n' "$1" "$2" "$(tr -d '\\n\\t' <"$2" 2>/dev/null)"; }
if [ "$DT_AGENT" = codex ]; then
  for f in "$HOME/.codex/thread-writer-locks/$DT_SHOWN"*.lock; do tell 0:00 "$f"; done
  exit 0
fi
all=$(ps -A -o pid= -o pgid= -o etime=) || exit 1
printf '%s\\n' "$all" | while read -r pid group age; do
  [ "$group" = "$DT_GROUP" ] || continue
  if [ "$DT_AGENT" = claude ]; then tell "$age" "$HOME/.claude/sessions/$pid.json"
  else for f in "$HOME"/.omo/agent/sessions/*/session-holders/*/"$pid.json"; do tell "$age" "$f"; done
  fi
done
exit 0`;

// ps etime: [[days-]hours:]minutes:seconds
const secondsOf = (age: string): number => {
  const [clock = "", days = "0"] = age.split("-").toReversed();
  return clock.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86_400;
};

const entryOf = (line: string): Entry[] => {
  const [age = "", path = "", content = ""] = line.split("\t");
  if (path === "") return [];
  return [{ ageSeconds: secondsOf(age), path, holds: rawOf(parseJson(content)) }];
};

const folderOf = (path: string): string => path.split("/").at(-2) ?? "";
const fileOf = (path: string): string => path.split("/").at(-1) ?? "";

const idIn = (agent: NamedAgent, entry: Entry): string => {
  if (agent === "claude") return text(entry.holds, "sessionId") ?? "";
  return agent === "omo" ? folderOf(entry.path) : fileOf(entry.path).replace(/\.lock$/, "");
};

// A record left by an earlier process with this pid names a start before this process began. Both
// clocks are the machine's own; ps counts whole seconds.
const CLOCK_SLACK_MS = 2000;

const isOlderThanItsProcess = (entry: Entry, nowMs: number): boolean => {
  const started = count(entry.holds, "startedAt") ?? count(entry.holds, "processStartedAtMs");
  // A clock or an age that is no number compares false with everything: that must not read as fresh.
  const isOfThisProcess =
    started !== undefined &&
    nowMs > 0 &&
    started + CLOCK_SLACK_MS >= nowMs - entry.ageSeconds * 1000;
  return !isOfThisProcess;
};

const NO_RECORD: Readonly<Record<NamedAgent, string>> = {
  claude: "claude keeps no record of this process in ~/.claude/sessions",
  omo: "omo keeps no session holder for this process in ~/.omo/agent/sessions, as in the middle of a switch",
  codex: "codex has no lock file for the thread id in its title",
};

/** What EVIDENCE_SCRIPT printed, judged. Whatever does not name exactly one id names none. */
export const judged = (agent: NamedAgent, printed: string): Verdict => {
  const [clock = "", ...lines] = printed.split("\n");
  const entries = lines.flatMap(entryOf);
  const [entry, second] = entries;
  if (entry === undefined) return { reason: NO_RECORD[agent] };
  if (second !== undefined) {
    return { reason: `${agent} names ${entries.length} conversations here, as in a switch` };
  }
  if (agent !== "codex" && isOlderThanItsProcess(entry, Number(clock) * 1000)) {
    return { reason: `${agent}'s record is of an earlier process, or was read half written` };
  }
  if (agent === "claude" && text(entry.holds, "kind") !== "interactive") {
    return { reason: "claude's record is not of an interactive session" };
  }
  if (agent === "claude" && "parkedJobId" in entry.holds) {
    return {
      reason:
        "claude moved this session to its agents view, and does not say which one it shows since",
    };
  }
  const id = idIn(agent, entry);
  return UUID.test(id) ? { id } : { reason: `${agent}'s record names no conversation id` };
};
