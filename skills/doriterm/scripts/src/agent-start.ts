// dt.agents.start(): an agent started with its first task, and whether the task got there. claude,
// codex and omo take the task on their command line, so no boot can drop it; any other name is an hc
// template, whose first message the core types. Either way it counts as delivered only once the agent
// is seen at work on it.
import { SIGN_IN, toldBy } from "./agents.ts";
import { statusOf } from "./child-facts.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { assertNever, DoritermError, fail, hasCode } from "./errors.ts";
import type { DisposableEventStream, EventFilter } from "./events.ts";
import { count, flag, isRaw, list, rawOf, text, type Raw } from "./json.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { realSchedule, type Schedule } from "./schedule.ts";
import { terminalHandle, type TerminalHandle } from "./terminal-handle.ts";
import { runTerminal, SPAWN_OPTIONS, type RunOptions } from "./terminals.ts";

export type AgentStartOptions = RunOptions & {
  /** More arguments for claude, codex or omo, such as ["--model", "..."]; a template has its own. */
  readonly args?: readonly string[];
  /** How long to watch for the agent to begin; 60 by default. The agent runs on either way. */
  readonly timeoutSeconds?: number;
};

/**
 * Why a task is not known to be delivered. `blocked`: the agent asks a person something first.
 * `error`: it reported an error before it began. `exited`: it ended before it began. `not_sent`:
 * the core did not type a template's task. `not_seen`: it runs, but was not seen to begin.
 */
export type UndeliveredReason = "blocked" | "error" | "exited" | "not_sent" | "not_seen";

export type AgentStart = {
  readonly terminal: TerminalHandle;
  /** True only when the agent was seen at work after it got the task. */
  readonly delivered: boolean;
  readonly reason: UndeliveredReason | undefined;
  /** What the agent, or the core, said about it. */
  readonly message: string | undefined;
  /** What to do next, naming the call. */
  readonly next: string;
};

export type AgentStartDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly events: (filter?: EventFilter) => DisposableEventStream;
  /** Tests pass one that fires when they say so. */
  readonly schedule?: Schedule;
};

/** Agents that take a first prompt as their last argument, and what they need before it under hc. */
const PROMPTED: ReadonlyMap<string, readonly string[]> = new Map([
  ["claude", []],
  // Its shared background server would run commands outside the terminal.
  ["codex", ["--no-daemon"]],
  ["omo", []],
]);
const DEFAULT_SECONDS = 60;
const QUIET = new Set(["title", "foreground", "label"]);

type Verdict = Pick<AgentStart, "delivered" | "reason" | "message">;

const usage = (message: string, hint: string): DoritermError =>
  new DoritermError("usage", `agents.start: ${message}`, hint);

/** A task these command lines would read as an option, a file or a subcommand is kept a prompt. */
const asPrompt = (task: string): string =>
  /^[-@]/.test(task) || /^[a-z][\w-]*$/i.test(task) ? ` ${task}` : task;

const undelivered = (reason: UndeliveredReason, message: string | undefined): Verdict => ({
  delivered: false,
  reason,
  message,
});

const ending = (raw: Raw): string =>
  `${text(raw, "reason") ?? "ended"}, exit code ${count(raw, "exit_code") ?? "none"}`;

const verdictOn = (raw: Raw): Verdict | undefined => {
  const first = raw["first_message"];
  if (isRaw(first) && !flag(first, "sent")) return undelivered("not_sent", text(first, "reason"));
  const status = statusOf(raw);
  if (status === "working" || (count(raw, "turn") ?? 0) > 0)
    return { delivered: true, reason: undefined, message: undefined };
  if (text(raw, "state") !== "live") return undelivered("exited", ending(raw));
  if (status !== "blocked" && status !== "error") return undefined;
  return undelivered(status, toldBy(rawOf(raw["status"])));
};

const nextFor = (address: string, { reason, message }: Verdict): string => {
  const term = `dt.terminal(${JSON.stringify(address)})`;
  switch (reason) {
    case undefined:
      return `dt.agents.wait({ for: "any", of: ${JSON.stringify(address)} }) tells when its turn ends`;
    case "blocked":
      if (message === SIGN_IN)
        return "tell the person which terminal waits; it has the task and begins once they signed in, so do not send it again";
      return `${term}.read() shows what it asks a person; it has the task and begins once that is answered, so do not send it again`;
    case "error":
      return `${term}.read(100) shows the error; send the task with ${term}.send(task, { key }) once it is resolved, or ${term}.close()`;
    case "exited":
      return `${term}.read(100) shows why, unless it was removed as it ended; fix that and start it again`;
    case "not_sent":
      return `the task was not typed: ${term}.read() shows what holds it up; then ${term}.send(task, { key })`;
    case "not_seen":
      return `it runs, but nothing shows that it began: ${term}.read() first, and send the task only if it is not there`;
    default:
      return assertNever(reason);
  }
};

/** Follows a started agent until it begins, cannot begin, or `seconds` have passed. */
const watch = async (deps: AgentStartDeps, address: string, seconds: number): Promise<Verdict> => {
  const look = async (): Promise<Verdict | undefined> => {
    try {
      return verdictOn(rawOf(await deps.rpc("terminal.get", { terminal: address })));
    } catch (error) {
      if (hasCode(error, "not_found")) return undelivered("exited", "it was removed as it ended");
      throw error;
    }
  };
  const stream = deps.events({ terminal: address });
  const cancel = (deps.schedule ?? realSchedule)(seconds * 1000, () => {
    void stream[Symbol.asyncDispose]();
  });
  try {
    for await (const { kind, value } of stream) {
      if (kind === "event" && QUIET.has(text(value, "type") ?? "")) continue;
      const verdict = await look();
      if (verdict !== undefined) return verdict;
    }
    return (
      (await look()) ?? undelivered("not_seen", `it reported no work within ${seconds} seconds`)
    );
  } catch (error) {
    // The agent runs: its address must reach the caller also when watching it fails.
    if (error instanceof DoritermError) return undelivered("not_seen", error.message);
    throw error;
  } finally {
    cancel();
    await stream[Symbol.asyncDispose]();
  }
};

type Launch = { readonly agent: string; readonly task: string; readonly args: readonly string[] };

const argvFor = async (
  rpc: Rpc,
  { agent, task, args }: Launch,
  on: string | undefined,
): Promise<readonly string[]> => {
  const flags = PROMPTED.get(agent);
  if (on === undefined || on === LOCAL) {
    const templates = list(rawOf(await rpc("templates.list", {})), "templates").flatMap(
      (each) => text(rawOf(each), "name") ?? [],
    );
    if (templates.includes(agent)) {
      if (args.length === 0) return [agent, task];
      throw usage(
        `${agent} is an hc template here, which takes no args`,
        "put them in the template's command, or start it without args",
      );
    }
    if (flags === undefined) {
      throw usage(
        `no agent named ${agent}`,
        `use one of ${[...new Set([...PROMPTED.keys(), ...templates])].join(", ")}; dt.run([program, ...args]) starts any other program`,
      );
    }
  }
  return flags === undefined ? [agent, task] : [agent, ...flags, ...args, asPrompt(task)];
};

/**
 * Another machine's templates cannot be listed, so what the name meant there is known only now. A
 * start that got the wrong words is ended: it is this call's own terminal.
 */
const checkMeant = async (
  terminal: TerminalHandle,
  { agent }: Launch,
  sent: { readonly argv: readonly string[]; readonly template: string | undefined },
): Promise<void> => {
  const expected = PROMPTED.has(agent)
    ? sent.template === undefined || sent.argv.length === 2
    : sent.template !== undefined;
  if (expected) return;
  await terminal.close();
  throw usage(
    sent.template === undefined
      ? `${agent} is no template on that machine`
      : `${agent} is an hc template on that machine and read the arguments as its task`,
    "the start was ended; use claude, codex, omo or the name of a template there, and rename a template that hides one of the three",
  );
};

export const agentStart =
  (deps: AgentStartDeps) =>
  async (agent: string, task: string, options: AgentStartOptions = {}): Promise<AgentStart> => {
    checkOptions(fail, "agents.start", options, [...SPAWN_OPTIONS, "on", "args", "timeoutSeconds"]);
    const { args = [], timeoutSeconds: seconds = DEFAULT_SECONDS, ...run } = options;
    if (task.trim() === "") throw usage("the task is empty", "dt.run([agent]) starts one without");
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw usage(`timeoutSeconds is ${String(seconds)}`, "pass a number of seconds");
    }
    const launch: Launch = { agent, task, args };
    const argv = await argvFor(deps.rpc, launch, run.on);
    const { address } = await runTerminal(deps.rpc, argv, run, deps.caller);
    const terminal = terminalHandle(deps.rpc, address, deps.caller);
    if (run.on !== undefined && run.on !== LOCAL) {
      const raw = await deps.rpc("terminal.get", { terminal: address }).catch((error: unknown) => {
        if (hasCode(error, "not_found")) return undefined;
        throw error;
      });
      if (raw !== undefined)
        await checkMeant(terminal, launch, { argv, template: text(rawOf(raw), "template") });
    }
    const verdict = await watch(deps, address, seconds);
    return { terminal, ...verdict, next: nextFor(address, verdict) };
  };
