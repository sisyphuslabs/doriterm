import { hostClocks } from "./host-clock.ts";
import { trackSessionResumed } from "../telemetry/track.ts";
import { recordRelayLink } from "./relay-stall-probe.ts";
import type { OpenConnection } from "./open-connection.ts";
import { SessionInput, sessionInput } from "./session-input.ts";
import { SessionResumer } from "./session-resume.ts";
import type { ReconnectSight } from "./visibility-watch.ts";
import type { UnprovenLinks } from "./wake.ts";

export interface ResumeWiringHooks {
  /** The store's open state says the session is being carried on (true) or is carried on or given up (false). */
  readonly resuming: (on: boolean) => void;
  /** Where the connection is listed while its session is being carried on, so typed input waits (#1370). */
  readonly links: UnprovenLinks;
  /** A dial to carry the session on failed and another follows. */
  readonly failed?: ((error: Error) => void) | undefined;
  readonly log?: ((line: string) => void) | undefined;
  /** Page visibility and window wake signals; defaults to global `document` and `window`. */
  readonly sight?: ReconnectSight | undefined;
}

/** A line silent for longer is given up long before (HEARTBEAT_TIMEOUT_MS): no answer later than this is waited for. */
const STALL_MAX_MS = 120_000;
/** At waking, how long the answer to a question behind input may take to be read before it counts as missing. */
const WAKE_GRACE_MS = 5_000;

/** A connection's session resume, as the store drives it: starts on a detach, is kicked by a wake, stops with the connection. */
export interface ResumeWiring {
  readonly resumer: SessionResumer;
  /** The link under the connection is gone or silent: true when the session took the loss and is being carried on. */
  readonly lost: (reason: Error) => boolean;
  readonly stop: () => void;
}

/**
 * Lets a connection's session outlive its socket (contract v1.11): the session is allowed to detach, and each detach
 * starts the resumer. Null for a connection with no session (the loopback path).
 */
export function wireResume(opened: OpenConnection, hooks: ResumeWiringHooks): ResumeWiring | null {
  const { session, connection } = opened;
  // Behind input for another machine that machine's core has to answer, not its host: any document will do but the clock.
  const ask = async (queued = false, machine?: string): Promise<unknown> => {
    const options = { timeoutMs: STALL_MAX_MS, wakeGraceMs: WAKE_GRACE_MS, queued };
    return machine === undefined
      ? connection.call("server.status", {}, options)
      : connection.call("doc.get", { name: "doriface-host", on: machine }, options);
  };
  const uploading = (): boolean => connection.uploading;
  if (session === undefined) {
    // Nothing says afterwards which records arrived, so the doubt is kept short: this path ends on the computer itself.
    const local = new SessionInput(() => 0, ask, uploading, true);
    sessionInput.set(connection, local);
    connection.raw.onFrame(() => local.heard());
    return null;
  }
  let breaks = 0;
  /**
   * What waited goes to the same streams, behind one answer of the core. A program that ended meanwhile is told before
   * that answer, so what was typed for it still waits by then instead of going to a stream the core has closed (#5183).
   */
  const afterAnswer = async (): Promise<void> => {
    const since = breaks;
    const { inputs } = input;
    const answered = await connection.call("server.status", {}, { timeoutMs: STALL_MAX_MS }).then(
      () => true,
      () => false,
    );
    if (since !== breaks) return;
    if (answered) input.breakOver(inputs);
    hooks.links.settle(connection, answered);
  };
  const resumer = new SessionResumer(session, {
    resuming: (on) => {
      breaks += 1;
      if (on) hooks.links.start(connection);
      hooks.resuming(on);
      if (on) return;
      // Given up: what waited goes to the next connection's stream. The session is detached still then, and closed only
      // after this: written into it now, input would go with it.
      if (session.secure.closed || session.secure.detached) hooks.links.settle(connection, false);
      else void afterAnswer();
    },
    carried: () => {
      connection.carriedOn();
      input.lineBack();
      hostClocks.carriedOn(connection);
      trackSessionResumed(opened.path);
    },
    failed: hooks.failed,
    log: hooks.log,
    sight: hooks.sight,
  });
  recordRelayLink(session.secure.link);
  const input = new SessionInput(
    () => session.secure.counters.sent,
    ask,
    uploading,
    false,
    (machine) => ({
      movesAgain: (long) => hostClocks.movesAgain(connection, machine, long),
      stoodFor: (since) => hostClocks.stoodFor(connection, machine, since),
    }),
  );
  sessionInput.set(connection, input);
  connection.raw.onFrame(() => input.heard());
  session.secure.allowResume({ endsAt: input.endsAt });
  const unsubscribe = session.secure.onDetached((reason) => {
    input.lineLost();
    resumer.start(reason);
  });
  return {
    resumer,
    lost: (reason) => session.secure.lost(reason),
    stop: () => {
      unsubscribe();
      resumer.stop();
    },
  };
}
