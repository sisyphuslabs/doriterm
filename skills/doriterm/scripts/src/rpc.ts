import { coreError, DoritermError, REPORT_HC } from "./errors.ts";
import { lostReplyHint, repeatOf, throughRestart, wrote, type Restart } from "./hc-retry.ts";
import {
  hcConfig,
  hcSocketPath,
  processWhere,
  type HcConfig,
  type HcOptions,
  type HcWhere,
} from "./hc-socket.ts";
import { compact, count, isRaw, parseJson, rawOf, text, type Raw } from "./json.ts";
import { exchange } from "./lines.ts";

export type { HcOptions, HcWhere } from "./hc-socket.ts";
/** Aborting `signal` hangs up on hc, which ends an exec whose caller has gone. */
export type Rpc = (method: string, params?: Raw, signal?: AbortSignal) => Promise<unknown>;

export const LOCAL = "local";

export const onOf = (machine: string): Raw => (machine === LOCAL ? {} : { on: machine });

export const addressOn = (machine: string, terminal: string): string =>
  machine === LOCAL ? terminal : `${machine}/${terminal}`;

/** An address as hc takes it: hc names this machine's terminals bare, so `local/t3` is `t3`. */
export const hcAddress = (address: string): string =>
  address.startsWith(`${LOCAL}/`) ? address.slice(LOCAL.length + 1) : address;

// hc's own defaults: a wait checks in after its config's wait_timeout (else 180 s); an exec is
// ended after 60 s and never runs past 600 s.
const DEFAULT_SECONDS = 180;
const EXEC_SECONDS = 60;
export const EXEC_MAX_SECONDS = 600;
const MARGIN_SECONDS = 60;
/** How long a call that names no timeout waits for its reply. */
export const REPLY_MS = (DEFAULT_SECONDS + MARGIN_SECONDS) * 1000;

const waits = (method: string, params: Raw): boolean =>
  method === "terminal.wait" ||
  ((method === "terminal.run" || method === "terminal.send") && params["wait"] === true);

const replySeconds = (
  method: string,
  params: Raw,
  waitTimeout: () => number | undefined,
): number => {
  const asked = params["timeout"];
  // hc reads a negative timeout as 0.
  const given =
    typeof asked === "number" && Number.isFinite(asked) ? Math.max(asked, 0) : undefined;
  if (method === "machine.exec") return Math.min(given ?? EXEC_SECONDS, EXEC_MAX_SECONDS);
  if (given !== undefined) return given;
  return waits(method, params) ? Math.max(waitTimeout() ?? 0, DEFAULT_SECONDS) : DEFAULT_SECONDS;
};

// JSON has no NaN or Infinity: such a timeout would reach the core as null. Any other value goes
// to hc as given, so hc refuses what it refuses.
const sendable = (params: Raw): Raw => {
  const asked = params["timeout"];
  if (typeof asked !== "number" || Number.isFinite(asked)) return params;
  return Object.fromEntries(Object.entries(params).filter(([key]) => key !== "timeout"));
};

const answerOf = (method: string, reply: Raw): { readonly value: unknown } | Error | undefined => {
  if (reply["id"] !== 1) return undefined;
  if ("error" in reply) {
    const error = reply["error"];
    return isRaw(error)
      ? replyError(method, error)
      : new DoritermError(
          "bad_reply",
          `hc ${method}: the error in the reply is not an object`,
          REPORT_HC,
        );
  }
  if ("result" in reply) return { value: reply["result"] };
  return new DoritermError(
    "bad_reply",
    `hc ${method}: the reply holds neither a result nor an error`,
    REPORT_HC,
  );
};

// hc's generic pointer names no method, so the reader cannot tell which schema to read.
const BARE_SCHEMA = /^see `hc schema`\.?$/;

// hc refuses an exec past its limit with the kind it gives a dropped link (`unavailable`); only
// the message tells a machine that answers apart from one that is gone (herdr-core exec.rs).
const EXEC_SLOTS_FULL = /\b\d+ execs are running already\b/;

// It refuses a send to a program that is just starting, before it types, with that same kind; its hint
// says that nothing was typed.
const STILL_STARTING = /^nothing was typed\b/;

export const replyError = (method: string, error: Raw): DoritermError => {
  const data = rawOf(error["data"]);
  const hint = text(data, "hint");
  const kind = text(data, "kind") ?? "hc_error";
  const message = text(error, "message") ?? "error";
  if (kind === "unavailable" && EXEC_SLOTS_FULL.test(message)) {
    return new DoritermError(
      "exec_slots_full",
      `hc ${method}: ${message}`,
      "the machine answers, but every exec slot is taken until one ends: read with files.read, " +
        "run with spawn and wait with term.wait, which take no slot; retry the exec after one ends",
    );
  }
  if (kind === "unavailable" && hint !== undefined && STILL_STARTING.test(hint)) {
    return new DoritermError(
      "still_starting",
      `hc ${method}: ${message}`,
      "nothing was typed; wait for what the program prints when it is ready, " +
        "term.wait({ output }), then send again, with the same key if it had one",
    );
  }
  // hc's own hint is a command line, which a script has no use for.
  if (kind === "not_text") {
    return coreError(kind, `hc ${method}: ${message}`, "files.readBytes(path) reads its bytes");
  }
  return coreError(
    kind,
    `hc ${method}: ${message}`,
    hint !== undefined && BARE_SCHEMA.test(hint)
      ? `\`hc schema ${method}\` lists what ${method} takes; fix the argument the message names`
      : hint,
  );
};

/** The core's name on a `socketError` (lines.ts). */
export const hcUnreachable = (error: DoritermError): DoritermError =>
  error.code === "socket_denied"
    ? new DoritermError(
        "hc_denied",
        `hc core not reached: ${error.message}`,
        "nothing was sent, and the core may well be running: allow this process to open that " +
          "socket (its owner and mode, or the sandbox's rules), then call again",
      )
    : new DoritermError(
        "hc_unreachable",
        `hc core unreachable: ${error.message}`,
        "nothing was sent: dt.hc.server.status() waits for a core that restarts, then call again; " +
          "start a stopped one with: hc server start",
      );

// What is left of the caller's wait when it is sent again.
const waitLeft = (params: Raw, elapsedMs: number): Raw => {
  const timeout = count(params, "timeout");
  return timeout === undefined
    ? params
    : { ...params, timeout: Math.max(timeout - elapsedMs / 1000, 0) };
};

/** With `restart`, a call that is safe to repeat outlives a restart of the core (hc-retry.ts). */
export const hcRpc =
  (options: HcOptions = {}, where: HcWhere = processWhere(), restart?: Restart): Rpc =>
  async (method, params = {}, signal) => {
    let read: HcConfig | undefined;
    const config = (): HcConfig => (read ??= hcConfig(where));
    // One address for every try: a restart must not lead the call to another core.
    const unix = hcSocketPath(options, where, config);
    const once = (name: string, given: Raw): Promise<unknown> =>
      exchange({
        unix,
        request: { jsonrpc: "2.0", id: 1, method: name, params: sendable(given) },
        budgetMs: (replySeconds(name, given, () => config().waitTimeout) + MARGIN_SECONDS) * 1000,
        signal,
        settle: (reply) => answerOf(name, reply),
        unreachable: hcUnreachable,
        closed: (detail) =>
          new DoritermError(
            "hc_failed",
            `hc ${name}: the connection closed before a reply${detail}`,
            lostReplyHint(name, given),
          ),
        timedOut: (ms) =>
          new DoritermError(
            "hc_timeout",
            `hc ${name} gave no reply in ${ms} ms`,
            "check the core is not stuck (hc server status); the call may still finish",
          ),
      });
    if (restart === undefined) return once(method, params);
    const repeat = repeatOf(method, params);
    if (repeat === "single") return once(method, params);
    // The caller still holds `params`: what is sent again is what was sent first.
    const own = rawOf(parseJson(JSON.stringify(sendable(params))));
    const lookAgain = (): Promise<unknown> =>
      throughRestart(
        {
          repeat: "read",
          signal,
          send: () => once("doc.get", compact({ name: own["name"], on: own["on"] })),
        },
        restart,
      );
    return throughRestart(
      {
        repeat,
        signal,
        send: (elapsedMs) => once(method, elapsedMs === 0 ? own : waitLeft(own, elapsedMs)),
        settle: (refusal) =>
          method === "doc.set" ? wrote(own, refusal, lookAgain) : Promise.resolve(undefined),
      },
      restart,
    );
  };
