// The ticket a worker seals its report with: a private file on its own machine, found by the task's id. The one who
// hands the task out writes it by running surface/ticket.ts there with the ticket on standard input: it stands in no command
// line, no terminal, no message and no document.
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { quote } from "./dialect/shell-words.ts";
import { fail } from "./errors.ts";
import { count, isRaw, parseJson, text } from "./json.ts";
import type { ExecResult, Machine } from "./machine.ts";
import { taskFiles } from "./task-files.ts";
import type { SealedReport } from "./task-report-doc.ts";
import { isHex256, markOf } from "./task-seal.ts";

export type Ticket = { readonly secret: string; readonly atMs: number };

/** Where a machine's user keeps the tickets of its workers: the one place that decides how report() finds its own. */
export const ticketFolder = (env: NodeJS.ProcessEnv = process.env, home = homedir()): string =>
  join(env["XDG_STATE_HOME"] || join(home, ".local", "state"), "doriterm", "tickets");

/** The ticket for task `id`, or the receipt that took its place once the report was accepted. */
export type Held = { readonly secret: string } | { readonly mark: string };

/** Undefined when this user has nothing that counts. The id is checked before it is a path. */
export const heldFor = async (
  folder: string,
  id: string,
  nowMs: number,
): Promise<Held | undefined> => {
  const file = await taskFiles(folder).read(id, nowMs);
  if (file.kind !== "found") return undefined;
  const [secret, mark] = [text(file.value, "secret"), text(file.value, "mark")];
  if (isHex256(secret)) return { secret };
  return isHex256(mark) ? { mark } : undefined;
};

export const leaveReceipt = (folder: string, id: string, report: SealedReport): Promise<void> =>
  taskFiles(folder).replace(id, { mark: markOf(id, report), atMs: report.atMs });

/** The worker's machine, its bun, and the skill's cli.ts there. */
export type WorkerPlace = {
  readonly machine: Machine;
  readonly bun: string;
  readonly cli: string;
};

/**
 * What the worker's machine runs. The shell lets nothing but an id through; the folder and the file
 * are checked by the same code that reads them, which a shell alone could not do.
 */
export const ticketScript = (bun: string, cli: string, act: "add" | "drop"): string => {
  const command = [bun, join(dirname(cli), "surface", "ticket.ts"), act].map(quote).join(" ");
  return `LC_ALL=C; export LC_ALL
case "$DT_TASK" in r????????????????) ;; *) exit 2 ;; esac
case "\${DT_TASK#r}" in *[!0-9a-f]*) exit 2 ;; esac
exec ${command}`;
};

const run = (
  place: WorkerPlace,
  act: "add" | "drop",
  id: string,
  stdin = "",
): Promise<ExecResult> =>
  place.machine.exec(ticketScript(place.bun, place.cli, act), { env: { DT_TASK: id }, stdin });

export const giveTicket = async (place: WorkerPlace, id: string, ticket: Ticket): Promise<void> => {
  const { exitCode } = await run(place, "add", id, JSON.stringify(ticket));
  if (exitCode === 0) return;
  throw fail(
    "failed",
    "ticket_not_written",
    `the ticket of the task could not be written on ${place.machine.name} (exit ${exitCode ?? "none"})`,
    "make ~/.local/state on that machine a folder its user alone can write; nothing was handed out",
  );
};

export const takeTicket = async (place: WorkerPlace, id: string): Promise<void> => {
  await run(place, "drop", id);
};

export const runTicketCommand = async (
  folder: string,
  { act, id }: { readonly act: string; readonly id: string },
  stdin: () => Promise<string>,
): Promise<number> => {
  const files = taskFiles(folder);
  if (act === "drop") {
    await files.drop(id);
    return 0;
  }
  const given = parseJson(await stdin());
  if (act !== "add" || !isRaw(given)) return 2;
  const [secret, atMs] = [text(given, "secret"), count(given, "atMs")];
  if (!isHex256(secret) || atMs === undefined) return 2;
  await files.add(id, { secret, atMs }, atMs);
  return 0;
};
