// What the core shows of a child, the cursor entry that remembers it, and what is news between the
// two. Every fact here stays readable after it was read, unlike the core's own "seen" mark: that one
// is set as the core makes its answer, so an answer that is lost takes its news along.
import type { ChildCursor, ChildHappened, ChildNews } from "./child-news.ts";
import { answeredByCall, SIGN_IN, toldBy } from "./agents.ts";
import { assertNever, DoritermError } from "./errors.ts";
import { count, rawOf, text, type Raw } from "./json.ts";
import { signalName } from "./signals.ts";

/** One child as last read: its terminal, or why there is none. */
export type Child =
  | { readonly kind: "terminal"; readonly raw: Raw }
  | { readonly kind: "removed"; readonly ending: Raw | undefined }
  | { readonly kind: "unreadable" };

type Mark = {
  readonly turn: number;
  /** When its status word last changed; 0 when it never said one. */
  readonly statusMs: number;
  readonly pid: number;
  /** 0 while it runs. */
  readonly finishedMs: number;
};

const GONE = "gone";
const ENTRY = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/;

const badCursor = (address: string): DoritermError =>
  new DoritermError(
    "usage",
    `since holds no cursor entry for ${address}`,
    "pass the cursor of an earlier dt.agents.wait() answer unchanged, or leave since out",
  );

const markIn = (address: string, entry: string): Mark => {
  const found = ENTRY.exec(entry);
  if (found === null) throw badCursor(address);
  const [turn = 0, statusMs = 0, pid = 0, finishedMs = 0] = found.slice(1).map(Number);
  return { turn, statusMs, pid, finishedMs };
};

/** Refuses a cursor no wait returned, before anything is waited on. */
export const checkCursor = (cursor: ChildCursor): void => {
  for (const [address, entry] of Object.entries(cursor)) {
    if (typeof entry !== "string") throw badCursor(address);
    if (entry !== GONE) markIn(address, entry);
  }
};

export const isLive = (raw: Raw): boolean => text(raw, "state") === "live";

const markOf = (raw: Raw): Mark => ({
  turn: count(raw, "turn") ?? 0,
  statusMs: count(raw, "status_ms") ?? 0,
  pid: count(raw, "pid") ?? 0,
  finishedMs: isLive(raw) ? 0 : (count(raw, "finished_ms") ?? 1),
});

/** The cursor entry that takes everything `child` shows as handled; an unread child keeps its own. */
export const entryOf = (child: Child, was: string | undefined): string | undefined => {
  if (child.kind === "unreadable") return was;
  if (child.kind === "removed") return GONE;
  const { turn, statusMs, pid, finishedMs } = markOf(child.raw);
  return [turn, statusMs, pid, finishedMs].join(".");
};

// The program did not end by itself: what ran it is gone.
const LOST = new Set(["holder_lost", "stopped_by_restart", "host_shutdown", "server_stop"]);

const endedAs = (raw: Raw): "lost" | "exited" =>
  LOST.has(text(raw, "reason") ?? "") ? "lost" : "exited";

export const statusOf = (raw: Raw): string | undefined => text(rawOf(raw["status"]), "state");

/** What happened to a child since `entry`; undefined when all it shows was handled. */
export const happenedSince = (
  address: string,
  child: Child,
  entry: string | undefined,
): Exclude<ChildHappened, "working" | "unreadable"> | undefined => {
  if (child.kind === "unreadable" || entry === GONE) return undefined;
  const was = entry === undefined ? undefined : markIn(address, entry);
  if (child.kind === "removed") {
    // Its end was handled already; that its record was cleared away since says nothing new.
    if (was !== undefined && was.finishedMs > 0) return undefined;
    return child.ending === undefined ? "removed" : endedAs(child.ending);
  }
  const { raw } = child;
  const now = markOf(raw);
  if (now.finishedMs > 0) return now.finishedMs === was?.finishedMs ? undefined : endedAs(raw);
  // A kept terminal whose program was lost runs another one in the same place.
  if (
    was !== undefined &&
    was.finishedMs === 0 &&
    was.pid > 0 &&
    now.pid > 0 &&
    was.pid !== now.pid
  )
    return "lost";
  const status = statusOf(raw);
  const said = now.statusMs !== was?.statusMs;
  if (said && (status === "blocked" || status === "error")) return status;
  if (now.turn > 0 && now.turn !== was?.turn) return "turn_ended";
  return said && status === "done" ? "turn_ended" : undefined;
};

/** Whether a child has nothing under way: it ended, waits on a person, or finished a turn. */
export const atRest = (child: Child): boolean => {
  if (child.kind !== "terminal") return child.kind === "removed";
  if (!isLive(child.raw)) return true;
  const status = statusOf(child.raw);
  if (status === "working") return false;
  if (status !== undefined && status !== "idle") return true;
  // Before its first turn an idle agent has not begun its task, and a silent program just runs. After
  // one, no status means the agent left and its shell is back.
  return (count(child.raw, "turn") ?? 0) > 0;
};

const nextFor = (address: string, happened: ChildHappened, facts: Raw): string => {
  const status = statusOf(facts);
  const why = text(rawOf(facts["status"]), "kind");
  const term = `dt.terminal(${JSON.stringify(address)})`;
  switch (happened) {
    case "turn_ended":
      return status === "working"
        ? `a turn ended and it is at work again: ${term}.read(100) shows what it said, or wait for the next turn`
        : `read its result: ${term}.read(100); then ${term}.send(text, { key }) for more, or ${term}.close() when done`;
    case "blocked":
      if (why === "auth") return `it ${SIGN_IN}: tell them, then wait again with this cursor`;
      return answeredByCall(why)
        ? `it waits on a person: ${term}.read() shows the question; dt.agents.answer(${JSON.stringify(address)}, answer) answers it`
        : `it waits on a person: ${term}.read() shows what it asks. A person answers a permission question in the app, and one whose kind the program does not name: tell them, then wait again with this cursor`;
    case "error":
      return `read why: ${term}.read(100); then send it on with ${term}.send(text, { key }), or end it with ${term}.close()`;
    case "exited":
      return `its program ended: ${term}.read(100) if the terminal is still kept, then ${term}.remove()`;
    case "lost":
      return `its program was cut off, not finished: ${term}.read(100) shows how far it came; start the task again if it is still needed`;
    case "removed":
      return "its terminal and output are gone: look at what it was to produce, and start the task again if that is missing";
    case "unreadable":
      return "its machine does not answer, so nothing is known: dt.machines.list() shows its state; wait again with this cursor";
    case "working":
      return status === "working"
        ? "nothing yet: wait again with this cursor"
        : `it has ended no turn yet: ${term}.read() shows whether it has a task; or wait again with this cursor`;
    default:
      return assertNever(happened);
  }
};

export const newsOf = (address: string, child: Child, happened: ChildHappened): ChildNews => {
  const raw = child.kind === "terminal" ? child.raw : child.kind === "removed" ? child.ending : {};
  const facts = raw ?? {};
  const signal = count(facts, "signal");
  return {
    address,
    name: text(facts, "name"),
    happened,
    status: statusOf(facts),
    message: toldBy(rawOf(facts["status"])),
    turn: count(facts, "turn") ?? 0,
    exitCode: count(facts, "exit_code"),
    signalName: signalName(signal),
    next: nextFor(address, happened, facts),
  };
};
