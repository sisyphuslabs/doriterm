// Handing a task out so that its worker can report on it. Before the worker can run, the asker keeps its own record
// (task-own.ts) and the worker's machine gets the ticket (task-ticket.ts); the task's text names the task's id in one
// command that any agent with a shell can run.
import { join } from "node:path";
import { quote } from "./dialect/shell-words.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { machineFor } from "./machine.ts";
import { codeOf } from "./rpc-by-code.ts";
import { addressOn, LOCAL, type Rpc } from "./rpc.ts";
import type { Handed, OwnTasks } from "./task-own.ts";
import { newSecret, newTaskId } from "./task-seal.ts";
import { giveTicket, takeTicket, type WorkerPlace } from "./task-ticket.ts";
import { ownedOrRefuse, terminalHandle } from "./terminal-handle.ts";
import { runTerminal, SPAWN_OPTIONS, type RunOptions, type Terminal } from "./terminals.ts";

/** On the terminal a task was started in, so it is found even if its address was never recorded. */
export const TASK_LABEL = "dt.task";

type Reporting = {
  /** The absolute path of this skill's cli.ts on the worker's machine, when it is elsewhere. */
  readonly cli?: string;
};
/** Start a worker: `run` is its command line, and the task's text becomes the last argument. */
export type StartWorker = Reporting & RunOptions & { readonly run: readonly string[] };
/** Send the task to the worker that already runs in terminal `to`, once its turn has ended. */
export type SendWorker = Reporting & { readonly to: string };
export type HandOutOptions = StartWorker | SendWorker;

export type HandedOut = {
  /** What agents.result() takes: `r1a2...`, or `machine/r1a2...` for a worker elsewhere. */
  readonly task: string;
  /** The worker's terminal. */
  readonly address: string;
};

export type HandOutDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly now: () => number;
  readonly own: OwnTasks;
};

const TITLE_LENGTH = 80;

const FIND_CLI = `b=$(command -v bun || echo "$HOME/.bun/bin/bun")
c="\${DT_CLI:-$HOME/.agents/skills/doriterm/scripts/cli.ts}"
"$b" "$c" agents report --help | grep -q -e '--task <' && printf '%s\\n%s' "$b" "$c"`;

/** What reports from `machine`, tried there first: a worker without it can only go quiet. */
const workerPlace = async (
  deps: HandOutDeps,
  name: string,
  cli: string | undefined,
): Promise<WorkerPlace> => {
  const path = cli ?? (name === LOCAL ? join(import.meta.dir, "..", "cli.ts") : undefined);
  const machine = machineFor(deps.rpc, name, deps.caller);
  const found = await machine.exec(FIND_CLI, {
    timeoutSeconds: 60,
    ...(path === undefined ? {} : { env: { DT_CLI: path } }),
  });
  const [bun = "", script = ""] = found.stdout.split("\n");
  if (found.exitCode !== 0 || script === "") {
    throw fail(
      "unsupported",
      "no_report_command",
      `a worker on ${name} could not report: ${path ?? "~/.agents/skills/doriterm/scripts/cli.ts"} does not run there with agents report --task (exit ${found.exitCode ?? "none"})`,
      "nothing was handed out: install bun and update the doriterm skill on that machine, or name its cli.ts there with { cli }; a worker on Windows cannot be given a task yet",
    );
  }
  return { machine, bun, cli: script };
};

const withInstructions = (task: string, { bun, cli }: WorkerPlace, id: string): string =>
  // Agents read a first word like -x as an option and @x as a file.
  `${/^[-@]/.test(task) ? " " : ""}${task}

When this task is over, report once by running this in a shell on this machine:
${quote(bun)} ${quote(cli)} agents report --task ${id} --state completed --summary "<what you did and what you found>" --paths <absolute path of a file you made>
--state is completed, blocked (you cannot go on; say what you need) or failed. Repeat --paths for each file, or leave it out. The doriterm MCP tool agents_report takes the same values. Only the first report counts. Run it as the user you run as now: the command signs the report with a ticket kept for that user on this machine.`;

const START_OPTIONS = ["run", "cli", "on", ...SPAWN_OPTIONS];

const mayHaveHappened = (error: unknown): boolean =>
  !(error instanceof DoritermError) ||
  ["outcome_unknown", "timeout", "unreachable"].includes(error.kind);

const handedTo = (terminal: Terminal, turn: number): Handed => ({
  terminal: terminal.address.slice(terminal.address.lastIndexOf("/") + 1),
  pid: terminal.pid,
  turn,
});

/** Where the worker is, and how the text with the ticket reaches it. */
type Route = {
  readonly machine: string;
  readonly give: (message: string, id: string) => Promise<Handed>;
};

const startRoute = ({ rpc, caller }: HandOutDeps, options: StartWorker): Route => {
  checkOptions(fail, "agents.handOut", options, START_OPTIONS);
  const { run, cli: _, ...rest } = options;
  if (!Array.isArray(run) || run.length === 0) {
    throw fail(
      "usage",
      "bad_options",
      "agents.handOut needs a worker",
      'pass { run: ["claude"] } to start one, or { to: "t3" } for one that runs already',
    );
  }
  return {
    machine: options.on ?? LOCAL,
    give: async (message, id) => {
      const labels = { ...rest.labels, [TASK_LABEL]: id };
      return handedTo(await runTerminal(rpc, [...run, message], { ...rest, labels }, caller), 0);
    },
  };
};

const sendRoute = async ({ rpc, caller }: HandOutDeps, options: SendWorker): Promise<Route> => {
  checkOptions(fail, "agents.handOut", options, ["to", "cli"]);
  const worker = await ownedOrRefuse(rpc, options.to, "send to");
  if (worker.state !== "live") {
    throw fail(
      "wrong_state",
      "finished",
      `the program in ${options.to} is over; nothing was sent`,
      'start a worker with { run: ["claude"] }, or name one that runs',
    );
  }
  // Sent into a running turn it joins that turn, and no turn count tells whether it was begun.
  if (worker.status === "working") {
    throw fail(
      "busy",
      "worker_busy",
      `${options.to} is working; nothing was sent`,
      `dt.terminal("${options.to}").wait() returns when its turn ends; hand the task out then`,
    );
  }
  return {
    machine: worker.machine,
    give: async (message, id) => {
      const { turn } = await terminalHandle(rpc, worker.address, caller).send(message, {
        key: `task.${id}`,
        ...(worker.pid === undefined ? {} : { expect: { pid: worker.pid } }),
        ...(worker.status === "idle" ? { ifStatus: "idle" } : {}),
      });
      return handedTo(worker, turn);
    },
  };
};

export const handOutTask = async (
  deps: HandOutDeps,
  task: string,
  options: HandOutOptions,
): Promise<HandedOut> => {
  if (task.trim() === "") {
    throw fail(
      "usage",
      "bad_options",
      "agents.handOut: the task is empty",
      "say what the worker is to do, complete in itself",
    );
  }
  const { own, now } = deps;
  const { machine, give } =
    "to" in options ? await sendRoute(deps, options) : startRoute(deps, options);
  const place = await workerPlace(deps, machine, options.cli);
  const record = {
    id: newTaskId(),
    secret: newSecret(),
    machine,
    title: task.trim().slice(0, TITLE_LENGTH),
    by: deps.caller,
    atMs: now(),
    handed: undefined,
  };
  const { id, secret, atMs } = record;
  const name = addressOn(machine, id);
  const unclear = (error: unknown): DoritermError =>
    fail(
      "outcome_unknown",
      "handed_unclear",
      `task ${name} may have reached its worker (${codeOf(error)})`,
      `never hand it out again before dt.agents.result("${name}") tells what became of it`,
    );
  // Nobody got the task, so its files serve nobody; the refusal is what the caller must see. A ticket
  // that cannot be taken back now goes when its time is over.
  const undo = async (): Promise<void> => {
    await takeTicket(place, id).catch(() => undefined);
    await own.drop(id);
  };
  await own.add(record);
  await giveTicket(place, id, { secret, atMs }).catch(async (error: unknown) => {
    await undo();
    throw error;
  });
  const handed = await give(withInstructions(task, place, id), id).catch(async (error: unknown) => {
    if (mayHaveHappened(error)) throw unclear(error);
    await undo();
    throw error;
  });
  await own.replace({ ...record, handed }).catch((error: unknown) => {
    throw unclear(error);
  });
  return { task: name, address: addressOn(machine, handed.terminal) };
};
