// Results of handed-out work: dt.agents.handOut / report / result / tasks. A result is believed only when its seal
// proves that it was made with the ticket of that task; nothing of any other record is passed on.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import { list, rawOf, type Raw } from "./json.ts";
import { codeOf, rpcByCode } from "./rpc-by-code.ts";
import { addressOn, hcAddress, LOCAL, type Rpc } from "./rpc.ts";
import { ownTasks, type OwnTask } from "./task-own.ts";
import {
  editReport,
  readReports,
  type Reports,
  type ReportState,
  type SealedReport,
  type Standing,
  type TaskReport,
} from "./task-report-doc.ts";
import { judge, type Judged, type Unreported } from "./task-report-evidence.ts";
import { handOutTask, TASK_LABEL, type HandOutOptions } from "./task-report-handout.ts";
import { reportTask } from "./task-report-send.ts";
import { badTask, isSealed, isTaskId, stillKept } from "./task-seal.ts";
import { parseTerminal } from "./terminals.ts";

export type TaskResult = {
  readonly task: string;
  /** The worker's terminal; undefined when the hand-out never told where it went. */
  readonly address: string | undefined;
  /** `expired`: handed out or reported too long ago to count. */
  readonly state: ReportState | Unreported | "expired";
  /** What the worker reported; undefined without a report that its ticket made. */
  readonly report: Omit<TaskReport, "state"> | undefined;
  readonly evidence: string;
  readonly next: string;
};

export type TaskRow = {
  readonly task: string;
  readonly title: string;
  readonly address: string | undefined;
  /** Who handed it out: a terminal of this machine. */
  readonly by: string | undefined;
  readonly atMs: number;
  /** The state its worker reported; undefined until it does, `unknown` when that cannot be told now. */
  readonly reported: ReportState | "unknown" | undefined;
};

const splitTask = (task: string): { readonly machine: string; readonly id: string } => {
  const slash = task.lastIndexOf("/");
  const id = task.slice(slash + 1);
  if (!isTaskId(id)) throw badTask();
  return { machine: slash < 0 ? LOCAL : task.slice(0, slash), id };
};

const reportedResult = (task: string, own: OwnTask, report: SealedReport): TaskResult => {
  const { machine, handed } = own;
  const { state, summary, paths, atMs, from } = report;
  const sender = from ?? "a program outside a terminal";
  const moved = handed !== undefined && from !== handed.terminal;
  return {
    task,
    address: handed === undefined ? undefined : addressOn(machine, handed.terminal),
    state,
    report: { summary, paths, atMs, from },
    evidence: `made with this task's ticket, by its own word in ${sender}${moved ? `, not in ${handed.terminal}, which got the task` : ""}`,
    next:
      paths.length === 0
        ? "check the work itself: a report is a claim, not a proof of the work"
        : `check its paths on ${machine} with box.files.read: a report is a claim, not a proof of the work`,
  };
};

/** What stands in the document, by whether this task's ticket made it. */
type Verdict = SealedReport | "none" | "unverified" | "expired";

const verdictOn = (own: OwnTask, standing: Standing, nowMs: number): Verdict => {
  if (standing === undefined) return "none";
  if (standing === "malformed" || !isSealed(own.secret, own.id, standing)) return "unverified";
  return stillKept(standing.atMs, nowMs) ? standing : "expired";
};

const UNVERIFIED: Judged = {
  state: "unknown",
  evidence:
    "a record stands there for this task that was not made with this task's ticket, so nothing in it is passed on",
  next: "look at the worker's terminal and at the work itself; a report made with the ticket still takes that record's place, unless the ticket was used before",
};

const EXPIRED = {
  state: "expired",
  evidence:
    "a task and its report count for 30 days, and this one is older; what was kept of it is removed",
  next: "check the work itself, and hand the task out again if it is still needed",
} as const;

const unanswered = (error: unknown): error is DoritermError =>
  error instanceof DoritermError &&
  ["unreachable", "timeout", "outcome_unknown"].includes(error.kind);

export type TaskReportDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  /** Where this user keeps what it handed out, and where the tickets of workers of this machine lie. */
  readonly folders: { readonly tasks: string; readonly tickets: string };
  readonly now?: () => number;
};

export const taskReportApi = (deps: TaskReportDeps) => {
  const { caller, folders, now = Date.now } = deps;
  const rpc = rpcByCode(deps.rpc);
  const own = ownTasks(folders.tasks);

  const terminalOf = async (address: string): Promise<Raw | undefined> => {
    try {
      return rawOf(await rpc("terminal.get", { terminal: address }));
    } catch (error) {
      if (hasCode(error, "not_found")) return undefined;
      throw error;
    }
  };

  const judgeTask = async ({ id, machine, handed }: OwnTask): Promise<Judged> => {
    if (handed !== undefined) {
      const address = addressOn(machine, handed.terminal);
      return judge(address, handed, await terminalOf(address));
    }
    const reply = await rpc("terminal.list", { all: true, labels: { [TASK_LABEL]: id } });
    const labelled = list(rawOf(reply), "terminals")
      .map(parseTerminal)
      .filter((terminal) => terminal.machine === machine)
      .map((terminal) => terminal.address);
    // Any program can write a label, so it is a place to look and no proof.
    return {
      state: "unknown",
      evidence: `the hand-out never told whether it went through; ${labelled.length === 0 ? "no terminal there carries its label" : `its label is on ${labelled.slice(0, 3).join(", ")}`}`,
      next: "look there and at the work itself before you hand it out again",
    };
  };

  /** What an expired task left in the document goes too; if not now, then when the next report is written. */
  const clear = async (machine: string, id: string): Promise<void> => {
    try {
      await editReport(rpc, { id, machine, nowMs: now() }, (standing) =>
        standing === undefined ? undefined : null,
      );
    } catch (error) {
      if (!(error instanceof DoritermError)) throw error;
    }
  };

  const result = async (given: string): Promise<TaskResult> => {
    const task = hcAddress(given);
    const { machine, id } = splitTask(task);
    const none = { task, address: undefined, report: undefined };
    const kept = await own.read(id, now());
    if (kept.kind === "expired") {
      await clear(machine, id);
      return { ...none, ...EXPIRED };
    }
    const unverifiable = (why: string): TaskResult => ({
      ...none,
      state: "unknown",
      evidence: `this task ${why}: nothing about it can be verified here`,
      next: "ask where it was handed out; dt.agents.tasks() lists what this user handed out here",
    });
    if (kept.kind !== "found") {
      return unverifiable(
        kept.kind === "none"
          ? "was not handed out by this user on this machine"
          : "has a record here that others could change, so it is not read",
      );
    }
    if (kept.task.machine !== machine)
      return unverifiable(`was handed out from here as ${addressOn(kept.task.machine, id)}`);
    const { handed } = kept.task;
    const at = { ...none, address: handed && addressOn(machine, handed.terminal) };
    const look = async (): Promise<TaskResult | undefined> => {
      const verdict = verdictOn(kept.task, (await readReports(rpc, machine))(id), now());
      if (verdict === "none") return undefined;
      if (verdict === "unverified") return { ...at, ...UNVERIFIED };
      if (verdict !== "expired") return reportedResult(task, kept.task, verdict);
      await own.drop(id);
      await clear(machine, id);
      return { ...at, ...EXPIRED };
    };
    try {
      const first = await look();
      if (first !== undefined) return first;
      const judged = await judgeTask(kept.task);
      // It may have reported and ended since the record was read: look again before saying it did not.
      return (await look()) ?? { ...at, ...judged };
    } catch (error) {
      if (!unanswered(error)) throw error;
      return {
        ...at,
        state: "unknown",
        evidence: `${machine} does not answer (${codeOf(error)})`,
        next: "dt.machines.list() shows its link; a report is kept there, so read the result again once it is back",
      };
    }
  };

  const reportsOn = async (machine: string): Promise<Reports | undefined> => {
    try {
      return await readReports(rpc, machine);
    } catch (error) {
      // One machine that is away or gone must not hide the tasks of the others.
      if (error instanceof DoritermError) return undefined;
      throw error;
    }
  };

  return {
    /** Hands `task` to a worker it starts (`run`) or that runs already (`to`), with a way to report. */
    handOut: (task: string, options: HandOutOptions) =>
      handOutTask({ rpc, caller, now, own }, task, options),
    report: reportTask({ rpc, caller, now, tickets: folders.tickets }),
    /** What became of a handed-out task: its report, or why there is none and what shows it. */
    result,
    /** The tasks this user handed out from this machine, oldest first, for one who lost their names. */
    tasks: async (options: { readonly on?: string } = {}): Promise<readonly TaskRow[]> => {
      checkOptions(fail, "agents.tasks", options, ["on"]);
      const mine = (await own.all(now())).filter(
        ({ machine }) => options.on === undefined || machine === options.on,
      );
      const machines = [...new Set(mine.map(({ machine }) => machine))];
      const read = new Map(
        await Promise.all(machines.map(async (each) => [each, await reportsOn(each)] as const)),
      );
      return mine.map((task) => {
        const { id, machine, title, handed, by, atMs } = task;
        const reports = read.get(machine);
        const verdict = reports === undefined ? "unverified" : verdictOn(task, reports(id), now());
        const words = { none: undefined, unverified: "unknown", expired: "unknown" } as const;
        return {
          task: addressOn(machine, id),
          title,
          address: handed && addressOn(machine, handed.terminal),
          by,
          atMs,
          reported: typeof verdict === "string" ? words[verdict] : verdict.state,
        };
      });
    },
  };
};
