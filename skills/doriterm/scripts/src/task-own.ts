// What the one who hands a task out keeps of it, in a private folder of its own machine: the secret its worker seals
// the report with, and the facts a task without a report is judged by. Nothing of this is read from a document.
import { count, rawOf, text, type Raw } from "./json.ts";
import { taskFiles, type TaskFile } from "./task-files.ts";
import { isHex256 } from "./task-seal.ts";

/** Who got the task: its terminal on its machine, the program's pid and the turn it was at. */
export type Handed = {
  readonly terminal: string;
  readonly pid: number | undefined;
  readonly turn: number;
};

export type OwnTask = {
  readonly id: string;
  readonly secret: string;
  /** The worker's machine, by the name it had here. */
  readonly machine: string;
  readonly title: string;
  readonly by: string | undefined;
  readonly atMs: number;
  /** Absent until the hand-out is known to have gone through. */
  readonly handed: Handed | undefined;
};

const handedOf = (raw: Raw): Handed | undefined => {
  const [terminal, turn] = [text(raw, "terminal"), count(raw, "turn")];
  return terminal === undefined || turn === undefined
    ? undefined
    : { terminal, pid: count(raw, "pid"), turn };
};

const taskOf = (id: string, raw: Raw): OwnTask | undefined => {
  const [secret, machine, atMs] = [text(raw, "secret"), text(raw, "machine"), count(raw, "atMs")];
  if (!isHex256(secret) || machine === undefined || atMs === undefined) return undefined;
  return {
    id,
    secret,
    machine,
    title: text(raw, "title") ?? "",
    by: text(raw, "by"),
    atMs,
    handed: handedOf(rawOf(raw["handed"])),
  };
};

export type OwnRead =
  | { readonly kind: "found"; readonly task: OwnTask }
  | Exclude<TaskFile, { readonly kind: "found" }>;

export const ownTasks = (folder: string) => {
  const files = taskFiles(folder);
  const read = async (id: string, nowMs: number): Promise<OwnRead> => {
    const file = await files.read(id, nowMs);
    if (file.kind !== "found") return file;
    const task = taskOf(id, file.value);
    return task === undefined ? { kind: "not_private" } : { kind: "found", task };
  };
  return {
    read,
    drop: files.drop,
    add: (task: OwnTask): Promise<void> => files.add(task.id, task, task.atMs),
    replace: (task: OwnTask): Promise<void> => files.replace(task.id, task),
    /** Every task this user handed out here that still counts, oldest first. */
    all: async (nowMs: number): Promise<readonly OwnTask[]> => {
      const reads = await Promise.all((await files.ids()).map((id) => read(id, nowMs)));
      return reads
        .flatMap((each) => (each.kind === "found" ? [each.task] : []))
        .toSorted((a, b) => a.atMs - b.atMs);
    },
  };
};

export type OwnTasks = ReturnType<typeof ownTasks>;
