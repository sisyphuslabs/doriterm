import { lstatSync, realpathSync, statSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join, resolve as absolute } from "node:path";
import type { PairOffer } from "../shared/bridge.ts";
import { pairOfferAnswer } from "./pair-offer.ts";

const DEFAULT_ANSWER_TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 1024 * 1024;

export type RunningHostReply =
  | { readonly kind: "ok"; readonly result: unknown }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "no-host" }
  | { readonly kind: "unavailable"; readonly reason: string };

/**
 * Sends one control request line to a `doriface-host` already listening on `<stateDir>/host.sock` (peer-uid guarded,
 * mode 0600 inside the 0700 state dir). Returns `no-host` only when no live listener accepts the connection, so stale
 * sockets and absent services fall through to starting the bundled host while live host refusals stay reported.
 */
/** Every folder above `path`, up to the root. */
function above(path: string): string[] {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...above(parent)];
}

/**
 * Whether the app may ask at `path`, by the rules the host keeps for its own commands (apps/host/src/control.ts):
 * host.sock is this user's own socket, not a link to one. The state dir may be a link; the
 * folder it leads to is this user's alone, and nobody else can replace either. No host.sock at all is no host.
 */
function isOwnSocket(path: string): boolean {
  if (process.platform === "win32") return true;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return true;
  const own = process.getuid?.();
  const dir = dirname(path);
  const real = realpathSync(dir);
  const folder = statSync(real);
  const replaceable = [...above(real), ...above(absolute(dir))].some((each) => {
    const { mode } = statSync(each);
    return (mode & 0o002) !== 0 && (mode & 0o1000) === 0;
  });
  return stat.isSocket() && stat.uid === own && folder.uid === own && (folder.mode & 0o077) === 0 && !replaceable;
}

export function requestRunningHost(
  stateDir: string,
  request: Readonly<Record<string, unknown>>,
  timeoutMs = DEFAULT_ANSWER_TIMEOUT_MS,
): Promise<RunningHostReply> {
  const path = join(stateDir, "host.sock");
  if (!isOwnSocket(path)) {
    return Promise.resolve({
      kind: "unavailable",
      reason: "This computer's host.sock, or the folder it is in, is open to other users.",
    });
  }
  return new Promise((resolve) => {
    const socket = connect(path);
    let text = "";
    let connected = false;
    let settled = false;
    const done = (reply: RunningHostReply): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reply);
    };
    const timer = setTimeout(
      () => done({ kind: "unavailable", reason: "This computer's host did not answer in time." }),
      timeoutMs,
    );
    socket.setEncoding("utf8");
    socket.once("connect", () => {
      connected = true;
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > MAX_ANSWER_BYTES) {
        return done({ kind: "unavailable", reason: "This computer's host sent an answer that was too large." });
      }
      const end = text.indexOf("\n");
      if (end !== -1) done(parseControlReply(text.slice(0, end)));
    });
    socket.once("error", (error) =>
      done(connected ? { kind: "unavailable", reason: error.message } : { kind: "no-host" }),
    );
    socket.once("close", () => {
      if (!connected) return done({ kind: "no-host" });
      if (text === "") {
        return done({ kind: "unavailable", reason: "This computer's host closed the connection without answering." });
      }
      done(parseControlReply(text));
    });
  });
}

function parseControlReply(line: string): RunningHostReply {
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
  }
  if (typeof reply !== "object" || reply === null) {
    return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
  }
  const ok: unknown = Reflect.get(reply, "ok");
  if (ok === true) return { kind: "ok", result: Reflect.get(reply, "result") };
  if (ok === false) {
    const error: unknown = Reflect.get(reply, "error");
    return {
      kind: "error",
      message: typeof error === "string" && error !== "" ? error : "This computer's host refused the request.",
    };
  }
  return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
}

/**
 * Asks the doriface-host already running on `stateDir` (a service the install line set up, #2805) to open one device
 * offer over its control socket (`host.sock`, in the 0700 state dir). The app pairs with that host as a device (LEAD
 * ruling C) and never holds its client token.
 */
export async function runningHostOffer(stateDir: string): Promise<PairOffer | undefined> {
  const reply = await requestRunningHost(stateDir, { op: "pair-offer" });
  if (reply.kind !== "ok") return undefined;
  const answer = pairOfferAnswer(reply.result);
  return answer?.state === "pending" ? answer.offer : undefined;
}
