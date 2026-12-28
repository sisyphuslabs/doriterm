// What a call may do when the core or the host restarts under it. A restart closes every connection and
// takes the socket away until the next process listens on the same path. A read, and a write that is safe to
// repeat, waits for that and is sent again; any other write is sent at most once.
import { DoritermError, hasCode } from "./errors.ts";
import type { HcMethods } from "./hc/__generated__/api.ts";
import { count, rawOf, sameJson, type Raw } from "./json.ts";
import { pauseFor, realSchedule, type Schedule } from "./schedule.ts";

/**
 * How long a call waits for the core to answer again. Measured on hc 0.1.23, 40 restarts each with programs
 * running: `hc server restart` answers within 0.03 s, a restart over the socket or a crash after 3.1 s at
 * most, a second one right after the first after 6 s.
 */
export const RESTART_WAIT_SECONDS = 10;
const FIRST_PAUSE_MS = 10;
const LONGEST_PAUSE_MS = 250;

export type Restart = {
  readonly waitMs: number;
  readonly schedule: Schedule;
  readonly now: () => number;
};

/** The wait `connect({ restartWaitSeconds })` asks for; 0 turns it off. */
export const restartWait = (seconds: number = RESTART_WAIT_SECONDS): Restart | undefined => {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new DoritermError(
      "usage",
      `restartWaitSeconds is ${seconds}`,
      `give seconds, 0 to fail at once, or omit it for ${RESTART_WAIT_SECONDS}`,
    );
  }
  return seconds === 0
    ? undefined
    : { waitMs: seconds * 1000, schedule: realSchedule, now: Date.now };
};

export type Repeat = "read" | "repeatable" | "single";
type Row = {
  readonly repeat: Repeat;
  /** Tells, after a lost reply, whether the call took effect. */
  readonly look: string;
};

const READ: Row = { repeat: "read", look: "nothing was changed: call it again" };
const single = (look: string): Row => ({ repeat: "single", look });
const TERMINAL = "term.get() shows the terminal as it is now";
const SCREEN = "term.read() shows what reached the terminal";
const LISTED = "dt.terminals.list({ all: true }) shows whether it is there";
const MACHINES = "dt.machines.list() shows the machines as they are now";
const FILE = "read the file (box.files.read) to see whether it was written";
const STATUS = "dt.hc.server.status() shows the core's pid and uptime";
const PUT = "no read shows it; a second put leaves a second file beside the terminal";

/** Every method of schema/hc.openrpc.json; a method the schema lacks is a single write. */
const ROWS: { readonly [M in keyof HcMethods]: Row } = {
  hello: READ,
  "rpc.discover": READ,
  "server.status": READ,
  "templates.list": READ,
  "terminal.list": READ,
  "terminal.get": READ,
  "terminal.read": READ,
  "terminal.wait": READ,
  "file.read": READ,
  "doc.get": READ,
  "events.subscribe": READ,
  "machine.list": READ,
  // A compare-and-set at a version (`repeatOf`): `wrote` below tells a landed first try from another's write.
  "doc.set": { repeat: "repeatable", look: "dt.hc.doc.get() shows the value and its version" },
  "server.stop": single(STATUS),
  "server.restart": single(STATUS),
  "terminal.run": single(LISTED),
  "terminal.rm": single(LISTED),
  "terminal.kill": single(TERMINAL),
  "terminal.keep": single(TERMINAL),
  "terminal.label": single(TERMINAL),
  "terminal.attach": single(TERMINAL),
  "terminal.send": single(SCREEN),
  "terminal.keys": single(SCREEN),
  "terminal.interrupt": single(SCREEN),
  "terminal.put": single(PUT),
  "terminal.put_begin": single(PUT),
  "terminal.put_chunk": single(PUT),
  "terminal.put_finish": single(PUT),
  "terminal.put_abort": single(PUT),
  "machine.exec": single(
    "read what the command changes (box.files.read, or an exec that only looks)",
  ),
  "file.write": single(FILE),
  "file.edit": single(FILE),
  "machine.add": single(MACHINES),
  "machine.connect": single(MACHINES),
  "machine.rename": single(MACHINES),
  "machine.rm": single(MACHINES),
};

const UNKNOWN = single("read the state it changes");
const isKnown = (method: string): method is keyof HcMethods => Object.hasOwn(ROWS, method);
const rowOf = (method: string): Row => (isKnown(method) ? ROWS[method] : UNKNOWN);

// A label named by its caller's own uuid (`dori.sent.<key>/<uuid>`) has one writer, so writing it twice is
// writing it once. Any other label may hold another caller's newer value by the time it is sent again.
const OWN_LABEL = /\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const isOwnMark = (params: Raw): boolean => {
  const labels = Object.keys(rawOf(params["labels"]));
  return labels.length > 0 && labels.every((label) => OWN_LABEL.test(label));
};

// Sent again, these miss what came while nobody listened: output counts only from the start of the wait, and
// news of a child is told once.
const missesTheGap = (params: Raw): boolean =>
  params["output"] !== undefined || params["children"] !== undefined;

export const repeatOf = (method: string, params: Raw): Repeat => {
  if (method === "terminal.label" && isOwnMark(params)) return "repeatable";
  if (method === "terminal.wait" && missesTheGap(params)) return "single";
  if (method === "doc.set" && typeof params["version"] !== "number") return "single";
  return rowOf(method).repeat;
};

export const lostReplyHint = (method: string, params: Raw): string => {
  if (method === "terminal.wait" && missesTheGap(params)) {
    return "read what came meanwhile (term.read(), dt.terminals.list()) before you wait again";
  }
  const { repeat, look } = rowOf(method);
  return repeat === "read"
    ? look
    : `the call may have taken effect, look before you repeat it: ${look}`;
};

export type Attempts = {
  readonly repeat: Exclude<Repeat, "single">;
  readonly signal: AbortSignal | undefined;
  /** Sends the call once, `elapsedMs` after it was first sent. */
  readonly send: (elapsedMs: number) => Promise<unknown>;
  /** A later try was refused after an earlier one's reply was lost: the result, when that one landed. */
  readonly settle?: (refusal: DoritermError) => Promise<{ readonly value: unknown } | undefined>;
};

const NOT_SENT = ["hc_unreachable", "host_unreachable"];
const REPLY_LOST = ["hc_failed", "host_failed"];
const among = (codes: readonly string[], error: DoritermError): boolean =>
  codes.some((code) => hasCode(error, code));

const withNote = (error: DoritermError, note: string): DoritermError =>
  new DoritermError(error.code, `${error.message}${note}`, error.hint, error.kind);

/** Sends a call, and again after a restart when that is safe. Pauses are what the wait is counted in. */
export const throughRestart = async (call: Attempts, restart: Restart): Promise<unknown> => {
  const startedAt = restart.now();
  // A write whose reply was lost may have landed: from then on no failure can say that it did not.
  let lost: DoritermError | undefined;
  let waited = 0;
  let pause = FIRST_PAUSE_MS;
  for (;;) {
    try {
      return await call.send(restart.now() - startedAt);
    } catch (error) {
      if (!(error instanceof DoritermError)) throw error;
      const replyLost = among(REPLY_LOST, error);
      if (replyLost && call.repeat === "repeatable") lost ??= error;
      if (!replyLost && !among(NOT_SENT, error)) {
        if (lost === undefined) throw error;
        const settled = await call.settle?.(error);
        if (settled !== undefined) return settled.value;
        throw withNote(lost, `; sent again: ${error.message}`);
      }
      if (waited >= restart.waitMs) {
        throw withNote(
          lost ?? error,
          ` (waited ${restart.waitMs / 1000} s for it to answer again)`,
        );
      }
    }
    const ms = Math.min(pause, restart.waitMs - waited);
    await pauseFor(restart.schedule, ms, call.signal);
    waited += ms;
    pause = Math.min(pause * 2, LONGEST_PAUSE_MS);
  }
};

/**
 * Whether the doc.set whose reply was lost is the write that made the document's version. Its caller plans
 * again on `conflict`, so a landed write reported as one would be applied twice. Throws the conflict when
 * another write took the version; undefined when later writes hide which it was.
 */
export const wrote = async (
  params: Raw,
  refusal: DoritermError,
  read: () => Promise<unknown>,
): Promise<{ readonly value: unknown } | undefined> => {
  const from = count(params, "version");
  if (from === undefined || !hasCode(refusal, "conflict")) return undefined;
  const doc = await read().catch(() => undefined);
  const version = count(rawOf(doc), "version");
  if (version === undefined || version > from + 1) return undefined;
  if (version === from + 1 && sameJson(rawOf(doc)["value"] ?? null, params["value"] ?? null))
    return { value: { version: from + 1 } };
  throw refusal;
};
