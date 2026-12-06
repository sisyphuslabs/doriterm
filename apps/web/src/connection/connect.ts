import { HcConnection, HcHandshakeTimeoutError, HELLO_REQUEST_LINE } from "@doriface/client";
import type { ByteLink } from "@doriface/client";
import { base64urlDecode, CloseCode, type SecureSession, secureLink, SecureLinkError } from "@doriface/crypto";
import { clientSocketCount, connectRelayClient } from "@doriface/relay-client";
import { directDial, type PageAccess, pageAccess, parseDirectAddress } from "./direct-address.ts";
import { attemptDirect, DIRECT_BUDGET_MS, DirectFailure, type DirectReason, openDirectLink } from "./direct-attempt.ts";
import { directBudgetProbe } from "./direct-budget-probe.ts";
import { canForwardPlainWs, openForwardedLink } from "./direct-forward.ts";
import { DIRECT_PATH_ENABLED } from "./direct-switch.ts";
import { type DialBudget, relayUpgrades } from "./relay-dial-budget.ts";
import { BROWSER_DEPS, deviceKeyFor, type RelayDeps } from "./relay-deps.ts";
import { resolveRelayTraffic } from "./relay-traffic.ts";
import type { ResumableSession } from "./session-resume.ts";
import type { ConnectionSettings } from "./settings.ts";
import { loopbackOnly } from "./loopback-address.ts";
import { LinkAbortedError, LinkCloseError, openWebSocketLink } from "./ws-link.ts";

const SUBPROTOCOL = "doriface.v1";
const TOKEN_PREFIX = "doriface.token.";

/** The host no longer knows this device (revoked, or its state was reset): retrying cannot help, pairing again can. */
export class DeviceNotPairedError extends Error {
  override readonly name = "DeviceNotPairedError";
  constructor() {
    super("The host does not know this device anymore. Pair it again.");
  }
}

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
  const direct = await openDirect(settings, signal, deps, options);
  if ("connection" in direct) return { connection: direct.connection, path: "direct", session: direct.session };
  signal?.throwIfAborted();
  const relayed = await openRelaySession(settings, deps, signal, options.bestOf);
  const connection = await HcConnection.open(relayed, { helloSent: true, ...(signal === undefined ? {} : { signal }) });
  return {
    connection,
    path: "relay",
    // A resume carries a session on, so it needs no race for the nearest socket: one socket, one upgrade of the budget.
    session: {
      secure: relayed,
      redial: (again) => dialRelay(settings, again, deps.dials ?? relayUpgrades, 1, deps.createSocket),
    },
    ...(direct.reason === undefined ? {} : { directReason: direct.reason }),
  };
}

/**
 * A failure before the socket opened that says nothing of its own: an HTTP refusal of the upgrade (the gateway's 401 for
 * a wrong token) reaches the page as an abnormal close (1006) or as a socket that closed before opening. A close with a
 * code the host or relay chose (4404, 4408, 4400) already says why, and a cancelled attempt says nothing at all.
 */
function refusedWithoutCode(error: unknown): boolean {
  if (error instanceof LinkAbortedError) return false;
  return !(error instanceof LinkCloseError) || error.code === 1006;
}

/** How long the probe below waits for the host's tokenless route; a host that is there answers on loopback at once. */
const PROBE_MS = 2_000;

/**
 * Whether a host listens at `url`'s port though its `/v1/hc` did not open: the page cannot read the 401 a wrong token
 * gets before the upgrade (#2003), but `/v1/e2ee` on the same port takes no token, so its opening tells a refused token
 * from a host that is not there. Nothing is sent on it, and it is closed at once.
 */
async function answersWithoutToken(url: string, signal: AbortSignal | undefined): Promise<boolean> {
  const probe = new URL(url);
  probe.pathname = "/v1/e2ee";
  try {
    const link = await openWebSocketLink(probe.toString(), [], { timeoutMs: PROBE_MS, signal });
    link.close();
    return true;
  } catch {
    return false;
  }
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
      secure: (link) => openSessionOn(link, settings, deps),
    });
    const connection = await provedSession(secured, budgetMs - (performance.now() - startedAt), signal);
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
): Promise<HcConnection> {
  const left = Math.max(0, leftMs);
  try {
    return await HcConnection.open(link, {
      helloSent: true,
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
 * A relay socket to the host: the session's first (the nearest of up to 3), and each one a resume carries it on over
 * (`bestOf` 1: one socket, since the relay charges every socket of an unproven dial to the page's source, #2928 review).
 * Every dial first takes its sockets from the page's upgrade budget, so fresh connects and resumes together stay under
 * the relay's per-source limit (#2933 review).
 */
async function dialRelay(
  settings: ConnectionSettings,
  signal: AbortSignal | undefined,
  dials: DialBudget,
  bestOf?: number,
  createSocket?: RelayDeps["createSocket"],
): Promise<ByteLink> {
  const traffic = resolveRelayTraffic();
  const options = {
    relayUrl: settings.relayUrl,
    hostId: settings.hostId,
    ...(signal === undefined ? {} : { signal }),
    ...(bestOf === undefined ? {} : { bestOf }),
    ...(traffic === undefined ? {} : { traffic }),
    ...(createSocket === undefined ? {} : { createSocket }),
  };
  await dials.acquire(clientSocketCount(options), signal);
  return connectRelayClient(options);
}

async function openRelaySession(
  settings: ConnectionSettings,
  deps: RelayDeps,
  signal: AbortSignal | undefined,
  bestOf?: number,
): Promise<SecureSession> {
  return openSessionOn(
    await dialRelay(settings, signal, deps.dials ?? relayUpgrades, bestOf, deps.createSocket),
    settings,
    deps,
  );
}

const HELLO_LINE = new TextEncoder().encode(HELLO_REQUEST_LINE);

/**
 * The session both paths run after their socket is open: Noise IK as the initiator, pinned to the paired host key. hc's
 * hello rides in message 1, so its answer can come back with message 2 instead of a round trip later (#1271).
 */
async function openSessionOn(link: ByteLink, settings: ConnectionSettings, deps: RelayDeps): Promise<SecureSession> {
  const staticKey = await deviceKeyFor(link, deps, settings.keySlot);
  try {
    return await secureLink(link, {
      role: "initiator",
      hostId: settings.hostId,
      staticKey,
      remoteStatic: base64urlDecode(settings.hostKey),
      early: HELLO_LINE,
      recordBatching: true,
    });
  } catch (error) {
    if (error instanceof SecureLinkError && error.code === CloseCode.UnknownDevice) throw new DeviceNotPairedError();
    throw error;
  }
}
