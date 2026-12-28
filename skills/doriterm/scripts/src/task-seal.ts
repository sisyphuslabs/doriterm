// What proves that a report is the worker's: a seal over every field of it, made with a secret that only the one who
// handed the task out and the worker's user hold. Also the form of a task's id and how long a task counts.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fail, type DoritermError } from "./errors.ts";

export const KEEP_MS = 30 * 86_400_000;

const TASK_ID = /^r[0-9a-f]{16}$/;
const HEX_256 = /^[0-9a-f]{64}$/;

export const isTaskId = (id: string): boolean => TASK_ID.test(id);
export const badTask = (): DoritermError =>
  fail(
    "usage",
    "bad_task",
    "that is not the name of a handed-out task",
    "pass the task as dt.agents.handOut returned it, or the id in the text of your task",
  );
export const newTaskId = (): string => `r${randomBytes(8).toString("hex")}`;

export const newSecret = (): string => randomBytes(32).toString("hex");
/** Whether `given` has the form of a secret or of a seal. */
export const isHex256 = (given: string | undefined): given is string =>
  given !== undefined && HEX_256.test(given);

export const stillKept = (atMs: number | undefined, nowMs: number): boolean =>
  atMs !== undefined && nowMs - atMs < KEEP_MS;

export type Sealable = {
  readonly state: string;
  readonly summary: string;
  readonly paths: readonly string[];
  readonly atMs: number;
  readonly from: string | undefined;
};

type Sealed = Sealable & { readonly seal: string };

/** One text per report: a JSON list in a fixed order, so no two different reports read the same. */
const canonical = (id: string, { state, summary, paths, atMs, from }: Sealable): string =>
  JSON.stringify([id, state, summary, paths, atMs, from ?? null]);

export const sealOf = (secret: string, id: string, report: Sealable): string =>
  createHmac("sha256", Buffer.from(secret, "hex")).update(canonical(id, report)).digest("hex");

const sameHex = (a: string, b: string): boolean => {
  const [one, two] = [Buffer.from(a, "hex"), Buffer.from(b, "hex")];
  return one.length === two.length && timingSafeEqual(one, two);
};

export const isSealed = (secret: string, id: string, report: Sealed): boolean =>
  sameHex(report.seal, sealOf(secret, id, report));

/** What a receipt keeps of a sealed report: every field of it and its seal, and nothing that could seal another. */
export const markOf = (id: string, report: Sealed): string =>
  createHash("sha256").update(canonical(id, report)).update(report.seal).digest("hex");

export const isMarked = (mark: string, id: string, report: Sealed): boolean =>
  sameHex(mark, markOf(id, report));
