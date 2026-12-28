import { HcConnection, HcHandshakeTimeoutError } from "@doriface/client";
import type { ByteLink } from "@doriface/client";
import { type ClientSuite, earlyAllowed, type SecureSession } from "@doriface/crypto";
import {
  type ClientConnectOptions,
  clientSocketCount,
  connectRelayClient,
  FirstLink,
  openWithFirst,
} from "@doriface/relay-client";
import { directDial, type PageAccess, pageAccess, parseDirectAddress } from "./direct-address.ts";
import { attemptDirect, DIRECT_BUDGET_MS, DirectFailure, type DirectReason, openDirectLink } from "./direct-attempt.ts";
import { directBudgetProbe } from "./direct-budget-probe.ts";
import { canForwardPlainWs, openForwardedLink } from "./direct-forward.ts";
import { DIRECT_PATH_ENABLED } from "./direct-switch.ts";
import { pageFirstMessages } from "./first-messages.ts";
import { type DialPlace, relayUpgrades } from "./relay-dial-budget.ts";
import { BROWSER_DEPS, type RelayDeps } from "./relay-deps.ts";
import { resolveRelayTraffic } from "./relay-traffic.ts";
import { DeviceNotPairedError, openSessionOn } from "./session-open.ts";
import type { ResumableSession } from "./session-resume.ts";
import type { ConnectionSettings } from "./settings.ts";
import { loopbackOnly } from "./loopback-address.ts";
import { answersWithoutToken, refusedWithoutCode } from "./loopback-probe.ts";
import { openWebSocketLink } from "./ws-link.ts";

const SUBPROTOCOL = "doriface.v1";
const TOKEN_PREFIX = "doriface.token.";

export { DeviceNotPairedError };

/**
 * This computer's host is there and turned this page's loopback token down: it was started again with a new one. Dialing
 * again with the same token cannot help; the new token can (#2003).
 */
export class LoopbackTokenError extends Error {
  override readonly name = "LoopbackTokenError";
  constructor() {
    super("This computer's host no longer accepts this page's token. Set the token it prints now in Settings.");
  }
}

/** Which transport carried the session, so the workspace can say Direct or Relay (#446 §5). */
export type ConnectionPath = "direct" | "relay" | "loopback";

/** A session that opened, and the path it opened on; `directReason` says why direct did not carry it, when one is set. */
export interface OpenConnection {
  readonly connection: HcConnection;
  readonly path: ConnectionPath;
  readonly directReason?: DirectReason | undefined;
  /**
   * The encrypted session under the connection and how to dial its path again, so a dropped socket is carried on
   * instead of the session being opened anew (contract v1.11). Absent on the loopback path, which has no session.
   */
  readonly session?: ResumableSession | undefined;
}

export interface OpenOptions {
  /** What this page may open itself; the browser's own secure context and the desktop shell's forwarder (#446 §0). */
  readonly page?: PageAccess | undefined;
  /** The direct race's budget; the contract's 300 ms unless a test needs another. */
  readonly budgetMs?: number | undefined;
  /** This attempt dials the relay at once: the one before it was a direct link that dropped (#446 §4). */
  readonly skipDirect?: boolean | undefined;
  /** Runs the direct race though the switch is off (`DIRECT_PATH_ENABLED`): for tests of the mechanism only. */
  readonly directPath?: boolean | undefined;
  /**
   * How long the whole attempt may take before it fails and everything it opened is closed (#653). The store grows this
   * after an attempt times out, so a slower path still gets a chance while a dead one cannot hold the UI.
   */
  readonly deadlineMs?: number | undefined;
  /**
   * How many relay sockets to race (`RELAY_BEST_OF` = 3 on initial connects; 1 on reconnect retries and after 4404
   * HostOffline so offline probes never open 3 simultaneous sockets).
   */
  readonly bestOf?: number | undefined;
  /** Whether the machine is in view, for this attempt's dial and every resume of its session (#5381). */
  readonly place?: DialPlace | undefined;
}

/** This page's access: a secure context refuses plain `ws://` to another machine unless the shell forwards it (#449). */
const thisPage = (): PageAccess => ({ ...pageAccess(), forwardsPlainWs: canForwardPlainWs() });

/**
 * Opens a framed herdr-core connection with the given settings. In relay mode the relay carries the session (#2070).
 * With the direct path switched on, the desktop shell tries a saved direct address first with the same pinned Noise
 * session; the relay carries the session when direct does not answer within the budget, or fails for any reason, so a
 * broken direct address never costs the connection (#446 §2). A browser has no direct path either way: its sessions are
 * the relay's (#1381 §8).
 */
export async function connect(
  settings: ConnectionSettings,
  signal?: AbortSignal,
  deps: RelayDeps = BROWSER_DEPS,
  options: OpenOptions = {},
): Promise<OpenConnection> {
  const deadlineMs = options.deadlineMs;
  if (deadlineMs === undefined) return openOnPath(settings, signal, deps, options);
  return withinDeadline(settings, signal, deps, options, deadlineMs);
}

/**
 * The attempt bounded by `deadlineMs`: when it runs out, or the caller cancels, the attempt fails at once and anything
 * that arrives afterwards is closed instead of adopted (#653). Every step the attempt runs takes the controller's
 * signal, so a dial or handshake still in flight is closed rather than left to its own timeout.
 */
async function withinDeadline(
  settings: ConnectionSettings,
  signal: AbortSignal | undefined,
  deps: RelayDeps,
  options: OpenOptions,
  deadlineMs: number,
): Promise<OpenConnection> {
  const deadline = new AbortController();
  const fail = (reason: unknown): void => deadline.abort(reason instanceof Error ? reason : new Error(String(reason)));
  const timer = setTimeout(() => fail(new Error(`no session within ${deadlineMs} ms`)), deadlineMs);
  const onCaller = (): void => fail(signal?.reason);
  if (signal?.aborted === true) onCaller();
  else signal?.addEventListener("abort", onCaller, { once: true });
  const attempt = openOnPath(settings, deadline.signal, deps, options);
  try {
    return await Promise.race([
      attempt,
      new Promise<never>((_, reject) => {
        const onExpire = (): void => reject(deadline.signal.reason);
        if (deadline.signal.aborted) onExpire();
        else deadline.signal.addEventListener("abort", onExpire, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCaller);
    void attempt.then(
      (opened) => {
        if (deadline.signal.aborted) opened.connection.close();
        return undefined;
      },
      () => undefined,
    );
  }
}

async function openOnPath(
  settings: ConnectionSettings,
  signal: AbortSignal | undefined,
  deps: RelayDeps,
  options: OpenOptions,
): Promise<OpenConnection> {
  if (settings.mode === "loopback") {
    const url = loopbackOnly(settings.loopbackUrl, "hc");
    const link = await openWebSocketLink(
      url,
      [SUBPROTOCOL, TOKEN_PREFIX + settings.token],
      signal === undefined ? {} : { signal },
    ).catch(async (error: unknown) => {
      if (refusedWithoutCode(error) && (await answersWithoutToken(url, signal))) throw new LoopbackTokenError();
      throw error;
    });
    return { connection: await HcConnection.open(link, signal === undefined ? {} : { signal }), path: "loopback" };
  }
  // The host's pin (contract v1.14) decides the kind for both paths; a 4414 is tried once more with session-pq-eph.
  return deps.pins.dial(
    settings.hostId,
    (suite) => openHostPaths(settings, signal, deps, options, suite),
    (opened) => opened.session?.secure,
  );
}

async function openHostPaths(
  settings: ConnectionSettings,
  signal: AbortSignal | undefined,
  deps: RelayDeps,
  options: OpenOptions,
  suite: ClientSuite,
): Promise<OpenConnection> {
  const direct = await openDirect(settings, signal, deps, options, suite);
  if ("connection" in direct) return { connection: direct.connection, path: "direct", session: direct.session };
  signal?.throwIfAborted();
  const relayed = await openRelaySession(settings, deps, signal, options, suite);
  const helloSent = earlyAllowed(suite);
  const connection = await HcConnection.open(relayed, { helloSent, ...(signal === undefined ? {} : { signal }) });
  return {
    connection,
    path: "relay",
    // A resume carries a session on, so it needs no race for the nearest socket: one socket, one upgrade of the budget.
    session: {
      secure: relayed,
      redial: relayDial(settings, deps, { bestOf: 1, place: options.place }).next,
    },
    ...(direct.reason === undefined ? {} : { directReason: direct.reason }),
  };
}

type DirectOutcome =
  | { readonly connection: HcConnection; readonly session: ResumableSession }
  | { readonly reason: DirectReason | undefined };

/**
 * One direct attempt at a saved address. Every failure is a value here: the caller dials the relay next, so an address
 * that cannot be used costs a reason, never the connection.
 */
async function openDirect(
  settings: ConnectionSettings,
  signal: AbortSignal | undefined,
  deps: RelayDeps,
  options: OpenOptions,
  suite: ClientSuite,
): Promise<DirectOutcome> {
  // #2070: the direct path is off. connect() goes to the relay, and the address a file holds is left unused; no reason
  // is set, as no attempt was made.
  if (!(options.directPath ?? DIRECT_PATH_ENABLED)) return { reason: undefined };
  // #1381 §8: a browser reaches every member over the relay. Only the desktop shell's forwarder may dial a saved
  // address, so everywhere else connect() goes to the relay and the address an older file holds is left unused.
  if (!canForwardPlainWs()) return { reason: undefined };
  if (options.skipDirect === true) return { reason: undefined };
  const address = parseDirectAddress(settings.directUrl);
  if (!address.usable) return { reason: address.reason === "no address is set" ? undefined : "unusable-address" };
  const dial = directDial(address, options.page ?? thisPage());
  if (dial.kind === "blocked") return { reason: "blocked" };
  const open =
    dial.kind === "forward" ? (url: string, attempt: AbortSignal) => openForwardedLink(url, attempt) : undefined;
  const budgetMs = options.budgetMs ?? directBudgetProbe() ?? DIRECT_BUDGET_MS;
  const startedAt = performance.now();
  try {
    const secured = await attemptDirect({
      url: dial.url,
      ...(open === undefined ? {} : { open }),
      budgetMs,
      ...(signal === undefined ? {} : { signal }),
      secure: (link) => openSessionOn(link, settings, deps, suite),
    });
    const left = budgetMs - (performance.now() - startedAt);
    const connection = await provedSession(secured, left, signal, earlyAllowed(suite));
    const redial = (again: AbortSignal): Promise<ByteLink> =>
      open === undefined ? openDirectLink(dial.url, again) : open(dial.url, again);
    return { connection, session: { secure: secured, redial } };
  } catch (error) {
    return { reason: directFailureReason(error) };
  }
}

/**
 * Why the framed hello did not make a session, in the words the status bar uses. The error decides, never a clock: the
 * deadline's own timeout has a class of its own, while a handshake that finished early with an unusable answer (a core
 * mismatch, a malformed reply, a socket that closed) is the host's answer being wrong, not its absence (#744).
 */
export function helloFailureReason(error: unknown): DirectReason {
  return error instanceof HcHandshakeTimeoutError ? "no-answer" : "could-not-connect";
}

/**
 * The framed hello is the rest of the proof: it runs on what is left of the direct budget, so a host that answers the
 * Noise handshake and then stalls cannot hold the session instead of the relay (#640).
 */
async function provedSession(
  link: SecureSession,
  leftMs: number,
  signal: AbortSignal | undefined,
  helloSent: boolean,
): Promise<HcConnection> {
  const left = Math.max(0, leftMs);
  try {
    return await HcConnection.open(link, {
      helloSent,
      handshakeTimeoutMs: left,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    const reason = helloFailureReason(error);
    throw new DirectFailure(
      reason,
      reason === "no-answer" ? "no answer within the budget" : "the direct session was not proved",
      { cause: error },
    );
  }
}

function directFailureReason(error: unknown): DirectReason {
  return error instanceof DirectFailure ? error.reason : "could-not-connect";
}

/**
 * A relay socket to the host: the session's first (the first to open of up to 3), and each one a resume carries it on over
 * (`bestOf` 1: one socket, since the relay charges every socket of an unproven dial to the page's source, #2928 review).
 * Every dial first takes its sockets from the page's upgrade budget, so fresh connects and resumes together stay under
 * the relay's per-source limit (#2933 review), and tells it whether the relay was reached (#5381).
 */
function relayDial(
  settings: ConnectionSettings,
  { dials = relayUpgrades, createSocket, firstMessages = pageFirstMessages }: RelayDeps,
  { bestOf, place }: Pick<OpenOptions, "bestOf" | "place">,
) {
  const { relayUrl, hostId } = settings;
  const spend = async (signal: AbortSignal | undefined): Promise<ClientConnectOptions> => {
    const traffic = resolveRelayTraffic();
    const options = {
      relayUrl,
      hostId,
      firstMessages,
      ...(signal === undefined ? {} : { signal }),
      ...(bestOf === undefined ? {} : { bestOf }),
      ...(traffic === undefined ? {} : { traffic }),
      ...(createSocket === undefined ? {} : { createSocket }),
    };
    await dials.acquire(clientSocketCount(options), signal, { relayUrl, place });
    return options;
  };
  const ordinary = (options: ClientConnectOptions): Promise<ByteLink> =>
    dials.watch(relayUrl, connectRelayClient(options), options.signal);
  return {
    ordinary: async (signal?: AbortSignal): Promise<ByteLink> => ordinary(await spend(signal)),
    /** The next dial; where the relay takes it, the first message sent on it travels with it (#1271). */
    next: async (signal?: AbortSignal): Promise<ByteLink> => {
      const options = await spend(signal);
      if (!firstMessages.has(relayUrl)) return ordinary(options);
      const link = new FirstLink(options);
      dials.watch(relayUrl, link.opening, signal).catch(() => undefined);
      return link;
    },
  };
}

async function openRelaySession(
  settings: ConnectionSettings,
  deps: RelayDeps,
  signal: AbortSignal | undefined,
  options: OpenOptions,
  suite: ClientSuite,
): Promise<SecureSession> {
  const dial = relayDial(settings, deps, options);
  const open = (link: ByteLink): Promise<SecureSession> => openSessionOn(link, settings, deps, suite);
  const link = await dial.next(signal);
  return link instanceof FirstLink ? openWithFirst(link, open, () => dial.ordinary(signal)) : open(link);
}
