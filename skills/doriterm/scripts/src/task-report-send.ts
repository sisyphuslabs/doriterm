// The worker's side of a handed-out task: its one report, sealed with the task's ticket, on the core of its own machine.
import { win32 } from "node:path";
import { checkChoice, checkOptions } from "./dialect/refusals.ts";
import { fail, type DoritermError } from "./errors.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import {
  bytesOf,
  editReport,
  fits,
  MAX_PATH_LENGTH,
  MAX_PATHS,
  MAX_REPORT_BYTES,
  readReports,
  REPORT_STATES,
  type ReportState,
  type SealedReport,
  type TaskReport,
} from "./task-report-doc.ts";
import { badTask, isMarked, isSealed, isTaskId, sealOf } from "./task-seal.ts";
import { heldFor, leaveReceipt } from "./task-ticket.ts";

export type ReportOptions = {
  /** The id in the text of the worker's task. */
  readonly task: string;
  readonly state: ReportState;
  readonly summary: string;
  readonly paths?: readonly string[];
};

export type Reported = {
  readonly task: string;
  readonly state: ReportState;
  /** This same report was accepted before; sending it again changed nothing. */
  readonly repeated: boolean;
};

const noTicket = (id: string): DoritermError =>
  fail(
    "not_ours",
    "no_ticket",
    `this user has no ticket on this machine that task ${id} could be reported with now; nothing was recorded`,
    "run the command of your task on the machine you were started on, as the user you run as; a task counts for 30 days",
  );

const alreadyReported = (id: string, state: ReportState): DoritermError =>
  fail(
    "wrong_state",
    "already_reported",
    `task ${id} was already reported as ${state}; this report was not recorded`,
    "the first report stands; tell the one who gave you the task what changed in your own words",
  );

const checkReport = (options: ReportOptions): Omit<TaskReport, "atMs" | "from"> => {
  checkOptions(fail, "agents.report", options, ["task", "state", "summary", "paths"]);
  checkChoice(fail, "agents.report", "state", options.state, REPORT_STATES);
  const { state, summary, paths = [] } = options;
  if (summary.trim() === "") {
    throw fail(
      "usage",
      "bad_options",
      "agents.report: the summary is empty",
      "say in a sentence what was done, or what stops you, and report again",
    );
  }
  const relative = paths.find((path) => !win32.isAbsolute(path));
  if (relative !== undefined) {
    throw fail(
      "usage",
      "bad_options",
      `agents.report: ${relative} is not an absolute path, and its reader stands in another folder`,
      "write every path from the root and report again",
    );
  }
  if (!fits({ summary, paths })) {
    throw fail(
      "too_large",
      "too_large",
      `the report takes ${bytesOf({ summary, paths })} bytes and names ${paths.length} paths; one may take ${MAX_REPORT_BYTES} bytes and name ${MAX_PATHS} paths of ${MAX_PATH_LENGTH} characters. Nothing was recorded`,
      "write the details to a file, name it in paths, and report again with a short summary",
    );
  }
  return { state, summary, paths: [...paths] };
};

const sameReport = (a: TaskReport, b: Omit<TaskReport, "atMs" | "from">): boolean =>
  a.state === b.state &&
  a.summary === b.summary &&
  JSON.stringify(a.paths) === JSON.stringify(b.paths);

type ReportDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly now: () => number;
  /** The folder of this machine's tickets. */
  readonly tickets: string;
};

export const reportTask =
  ({ rpc, caller, now, tickets }: ReportDeps) =>
  async (options: ReportOptions): Promise<Reported> => {
    const said = checkReport(options);
    const id = options.task;
    if (!isTaskId(id)) throw badTask();
    const held = await heldFor(tickets, id, now());
    if (held === undefined) throw noTicket(id);
    if ("mark" in held) {
      // Its ticket went with its report, whose answer the worker may never have seen.
      const standing = (await readReports(rpc, LOCAL))(id);
      if (standing === undefined || standing === "malformed" || !isMarked(held.mark, id, standing))
        throw noTicket(id);
      if (!sameReport(standing, said)) throw alreadyReported(id, standing.state);
      return { task: id, state: said.state, repeated: true };
    }
    const { secret } = held;
    let accepted: SealedReport | undefined;
    let repeated = false;
    await editReport(rpc, { id, machine: LOCAL, nowMs: now() }, (standing) => {
      repeated = false;
      const isOwn =
        standing !== undefined && standing !== "malformed" && isSealed(secret, id, standing);
      // Whatever else stands there is no report of this worker: it takes its place.
      if (!isOwn) {
        const report = { ...said, atMs: now(), from: caller };
        accepted = { ...report, seal: sealOf(secret, id, report) };
        return accepted;
      }
      if (!sameReport(standing, said)) throw alreadyReported(id, standing.state);
      accepted = standing;
      repeated = true;
      return undefined;
    });
    if (accepted !== undefined) await leaveReceipt(tickets, id, accepted);
    return { task: id, state: said.state, repeated };
  };
