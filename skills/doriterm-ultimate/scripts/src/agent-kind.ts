// Which agent a terminal runs, by the same rules the Doriterm app picks its icon with
// (sisyphuslabs/doriterm 7a7a8d39, apps/web/src/workspace/agent-kind.ts, keyed like herdr-app's
// defaults/programs.json): the program's own OSC 7501 report first, then the program in front,
// then the one the terminal started; through `env`, `exec`, `NAME=value`, a shell's `-c` and an
// interpreter's script.

export const AGENT_KINDS = [
  "claude",
  "codex",
  "cursor",
  "copilot",
  "gemini",
  "grok",
  "opencode",
  "amp",
  "kimi",
  "antigravity",
  "omo",
  "omp",
  "droid",
  "qwen",
  "qoder",
  "kiro",
] as const;

export type AgentKind = (typeof AGENT_KINDS)[number];

// `agent` is Cursor's CLI process name, so the generic word yields to that alias.
const ALIASES: Readonly<Record<string, AgentKind>> = {
  "claude-code": "claude",
  "cursor-agent": "cursor",
  agent: "cursor",
  "github-copilot": "copilot",
  "grok-build": "grok",
  "kimi-code": "kimi",
  kimicodecli: "kimi",
  "oh-my-pi": "omp",
  agy: "antigravity",
  qodercli: "qoder",
  "kiro-cli": "kiro",
};

const KINDS: ReadonlySet<string> = new Set(AGENT_KINDS);
const isKind = (name: string): name is AgentKind => KINDS.has(name);

const kindOf = (name: string): AgentKind | null => {
  const key = name.toLowerCase();
  if (isKind(key)) return key;
  return Object.hasOwn(ALIASES, key) ? (ALIASES[key] ?? null) : null;
};

const programName = (path: string): string =>
  (path.split(/[/\\]/u).at(-1) ?? path).replace(/^-+/u, "").replace(/\.exe$/iu, "");

const INTERPRETERS: ReadonlySet<string> = new Set([
  "node",
  "nodejs",
  "bun",
  "deno",
  "python",
  "python3",
  "tsx",
]);
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;
const SCRIPT_EXTENSION = /\.(?:[cm]?js|ts|py)$/iu;

// A script names the agent by its file, else by the nearest package folder under node_modules.
const scriptKind = (path: string): AgentKind | null => {
  const parts = path.split(/[/\\]/u).filter((part) => part !== "");
  const named = kindOf((parts.at(-1) ?? "").replace(SCRIPT_EXTENSION, ""));
  if (named !== null) return named;
  const tree = parts.lastIndexOf("node_modules");
  if (tree === -1) return null;
  for (const part of parts.slice(tree + 1, -1).toReversed()) {
    const kind = kindOf(part);
    if (kind !== null) return kind;
  }
  return null;
};

const commandWords = (argv: readonly string[]): readonly string[] => {
  const start = argv.findIndex(
    (word) => !(word === "env" || word === "exec" || ASSIGNMENT.test(word)),
  );
  return start === -1 ? [] : argv.slice(start);
};

const commandKind = (argv: readonly string[], depth = 0): AgentKind | null => {
  const [first, ...rest] = commandWords(argv);
  if (first === undefined) return null;
  const name = programName(first).toLowerCase();
  const direct = kindOf(name);
  if (direct !== null || depth > 1) return direct;
  if (INTERPRETERS.has(name)) {
    const script = rest.find((word) => !word.startsWith("-") && word !== "run");
    return script === undefined ? null : scriptKind(script);
  }
  if (SHELLS.has(name)) {
    const flagAt = rest.findIndex((word) => /^-[a-z]*c$/u.test(word));
    const command = flagAt === -1 ? undefined : rest[flagAt + 1];
    return command === undefined
      ? null
      : commandKind(command.split(/\s+/u).filter(Boolean), depth + 1);
  }
  return null;
};

export type Running = {
  readonly app: string | undefined;
  readonly foreground: { readonly name: string; readonly argv: readonly string[] } | undefined;
  readonly argv: readonly string[];
};

/** The agent a terminal runs; null for a shell, another program, or an agent with no known name. */
export const agentKind = (running: Running): AgentKind | null => {
  const reported = kindOf(running.app ?? "");
  if (reported !== null) return reported;
  const front = running.foreground;
  const argv = front === undefined ? [] : front.argv.length > 0 ? front.argv : [front.name];
  return commandKind(argv.length > 0 ? argv : running.argv);
};
