// The reports of a machine's workers: the document `doriterm.results` on that machine's core, a sealed report by task
// id. A worker writes only to its own core, so a report needs no link back to the one who handed the task out, and it
// outlives a restart of either side. Every program that reaches the core can write the document: what is read here has
// the form of a report and no more, until its seal is checked (task-seal.ts).
import { untilWritten } from "./doc-write.ts";
import { DoritermError, REPORT_HC } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { onOf, type Rpc } from "./rpc.ts";
import { isHex256, isTaskId, stillKept } from "./task-seal.ts";

export const RESULTS_DOC = "doriterm.results";

export const REPORT_STATES = ["completed", "blocked", "failed"] as const;
export type ReportState = (typeof REPORT_STATES)[number];

export type TaskReport = {
  readonly state: ReportState;
  readonly summary: string;
  readonly paths: readonly string[];
  readonly atMs: number;
  /** The terminal the report was sent from, by its own word (HC_TERMINAL_ID). */
  readonly from: string | undefined;
};
export type SealedReport = TaskReport & { readonly seal: string };

export const MAX_REPORTS = 200;
/** What a summary and its paths may take: with MAX_REPORTS of them the document stays under hc's 1 MiB. */
export const MAX_REPORT_BYTES = 4000;
export const MAX_PATHS = 50;
export const MAX_PATH_LENGTH = 1024;
const MAX_FROM_LENGTH = 64;
/** A clock may be set back a little; a report from later than that is none of this machine's. */
const CLOCK_SLACK_MS = 86_400_000;

type Said = Pick<TaskReport, "summary" | "paths">;

export const bytesOf = ({ summary, paths }: Said): number =>
  Buffer.byteLength(JSON.stringify({ summary, paths }));

export const fits = (said: Said): boolean =>
  // The lengths first: they are known without going through the text.
  said.summary.length <= MAX_REPORT_BYTES &&
  said.paths.length <= MAX_PATHS &&
  said.paths.every((path) => path.length <= MAX_PATH_LENGTH) &&
  bytesOf(said) <= MAX_REPORT_BYTES;

/** `raw` as a report; undefined when it does not have exactly the form report() writes. */
const reportOf = (raw: Raw): SealedReport | undefined => {
  const state = REPORT_STATES.find((each) => each === raw["state"]);
  const [summary, from, seal] = [text(raw, "summary"), text(raw, "from"), text(raw, "seal")];
  const atMs = count(raw, "atMs");
  const given = list(raw, "paths");
  if (state === undefined || summary === undefined || !isHex256(seal)) return undefined;
  if (atMs === undefined || !Number.isSafeInteger(atMs)) return undefined;
  if (from !== undefined && from.length > MAX_FROM_LENGTH) return undefined;
  const paths = given.filter((path): path is string => typeof path === "string");
  if (paths.length !== given.length || !fits({ summary, paths })) return undefined;
  return { state, summary, paths, atMs, from, seal };
};

const read = async (rpc: Rpc, machine: string) => {
  const reply = rawOf(await rpc("doc.get", { name: RESULTS_DOC, ...onOf(machine) }));
  const version = count(reply, "version");
  if (version === undefined) {
    throw new DoritermError("bad_reply", `doc.get ${RESULTS_DOC} returned no version`, REPORT_HC);
  }
  return { version, reports: rawOf(rawOf(reply["value"])["reports"]) };
};

/** What stands in the document for a task: nothing, something that is no report, or a report. */
export type Standing = SealedReport | "malformed" | undefined;

const standingIn = (reports: Raw, id: string): Standing =>
  Object.hasOwn(reports, id) ? (reportOf(rawOf(reports[id])) ?? "malformed") : undefined;

export type Reports = (id: string) => Standing;

export const readReports = async (rpc: Rpc, machine: string): Promise<Reports> => {
  const { reports } = await read(rpc, machine);
  return (id) => standingIn(reports, id);
};

/** The other reports worth keeping beside a new one: in form and in time, the latest of too many. */
const othersIn = (reports: Raw, id: string, nowMs: number): readonly [string, SealedReport][] =>
  Object.keys(reports)
    .filter((each) => each !== id && isTaskId(each))
    .flatMap((each): [string, SealedReport][] => {
      const report = standingIn(reports, each);
      if (report === undefined || report === "malformed") return [];
      const inTime = stillKept(report.atMs, nowMs) && report.atMs <= nowMs + CLOCK_SLACK_MS;
      return inTime ? [[each, report]] : [];
    })
    .toSorted(([, a], [, b]) => a.atMs - b.atMs)
    .slice(-(MAX_REPORTS - 1));

/**
 * Puts what `choose` makes of the report that stands there for `id` in its place, anew after a
 * conflict: a report, null for none, or undefined to write nothing.
 */
export const editReport = async (
  rpc: Rpc,
  { id, machine, nowMs }: { readonly id: string; readonly machine: string; readonly nowMs: number },
  choose: (standing: Standing) => SealedReport | null | undefined,
): Promise<void> =>
  untilWritten(async () => {
    const { version, reports } = await read(rpc, machine);
    const report = choose(standingIn(reports, id));
    if (report === undefined) return;
    const others = othersIn(reports, id, nowMs);
    const kept = report === null ? others : [...others, [id, report] as const];
    const value = { reports: Object.fromEntries(kept.map(([each, r]) => [each, compact(r)])) };
    await rpc("doc.set", { name: RESULTS_DOC, version, value, ...onOf(machine) });
  });
