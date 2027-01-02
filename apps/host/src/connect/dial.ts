import { openPairing } from "@doriface/client";
import {
  agentPairingCode,
  CloseCode,
  closeCodeOf,
  encodePairingHello,
  fingerprintOf,
  type KeyPair,
  PAIRING_TTL_MS,
  type PairingSecret,
  rawStaticKey,
  type SecureLink,
  secureLink,
  SecureLinkError,
} from "@doriface/crypto";
import {
  connectRelayClient,
  type CreateSocket,
  lookupPairSlot,
  pairSlotOf,
  systemWakeClock,
  type TrafficClass,
  type WebSocketLink,
} from "@doriface/relay-client";
import { HeldLink } from "./pipe.ts";
import { type KnownHost, KnownHosts } from "../state/known-hosts.ts";
import { SuitePins } from "../state/suite-pins.ts";
import type { ConnectTarget } from "./target.ts";

export interface DialOptions {
  readonly stateDir: string;
  readonly device: KeyPair;
  /** Overrides the relay a paired host was saved with, and is the relay a typed code is looked up on. */
  readonly relayUrl: string | undefined;
  readonly defaultRelayUrl: string;
  readonly deviceName: string;
  readonly log: (line: string) => void;
  /** For a typed code: the fingerprint (at least its first 4 groups) the person read off the host. */
  readonly fingerprint?: string | undefined;
  /** Lets a pairing replace a saved host whose key or relay differs; without it that pairing is refused. */
  readonly replace?: boolean | undefined;
  /** For tests: the sockets the relay links open. */
  readonly createSocket?: CreateSocket | undefined;
  /** `"mcp"` opens the host's MCP stream instead of its hc stream (contract v1.12); pairing is the same either way. */
  readonly stream?: "mcp" | undefined;
  readonly traffic?: TrafficClass | undefined;
  /** Offer the HC reply-shape compression (`"gzShape":1`) on an hc session; on unless false. */
  readonly shapeGzip?: boolean | undefined;
}

export interface Dialed {
  readonly secure: SecureLink;
  readonly link: WebSocketLink;
  readonly held: HeldLink;
}

/**
 * Reaching the host failed: the relay, the handshake, or the host's answer (as against a refusal this machine makes
 * itself before dialing: not paired, no fingerprint, a saved host that needs --replace). Keep the wire code
 * separate from the diagnostic so exit-code.ts can classify an initial refusal by stream.
 */
export class HostUnreachableError extends Error {
  override readonly name = "HostUnreachableError";
  readonly code: number | undefined;

  constructor(cause: Error) {
    super(cause.message, { cause });
    this.code = closeCodeOf(cause);
  }
}

/** Pairs first when the target is a link or code (again, if this machine paired before), then opens an IK session. */
export async function dial(target: ConnectTarget, options: DialOptions): Promise<Dialed> {
  const host = await resolveHost(target, options);
  return dialKnown(host, options, options.stream);
}

/** A verified roster supplies the same pinned host key as an individual pairing. */
export async function dialKnown(
  host: KnownHost,
  options: Pick<DialOptions, "stateDir" | "device" | "relayUrl" | "createSocket" | "traffic" | "shapeGzip">,
  stream: "roster" | "mcp" | undefined,
  signal?: AbortSignal,
): Promise<Dialed> {
  const relayUrl = options.relayUrl ?? host.relayUrl;
  try {
    return await new SuitePins(options.stateDir).dial(
      host.hostId,
      async (suite) => {
        const link = await connectRelayClient({
          relayUrl,
          hostId: host.hostId,
          ...socketOf(options),
          wakeClock: systemWakeClock,
          signal,
          ...(options.traffic === undefined ? {} : { traffic: options.traffic }),
        });
        const abort = () => link.close();
        signal?.addEventListener("abort", abort, { once: true });
        try {
          signal?.throwIfAborted();
          const held = new HeldLink(link);
          const session = { ...initiator(host, options.device, undefined, options.shapeGzip), suite };
          const secure = await secureLink(held, stream === undefined ? session : { ...session, stream });
          return { secure, link, held };
        } catch (error) {
          link.close();
          throw refusal(host.hostId, error, stream === "mcp" ? stream : undefined);
        } finally {
          signal?.removeEventListener("abort", abort);
        }
      },
      (dialed) => dialed.secure,
    );
  } catch (error) {
    throw new HostUnreachableError(error instanceof Error ? error : new Error(String(error)));
  }
}

/** What `doriface-host connect` prints per relay close code; the web app maps the same words back (machine-cause.ts). */
export const REFUSALS: Readonly<Record<number, (hostId: string) => string>> = {
  4400: (hostId) => `the handshake with host ${hostId} failed: its key may not match the one this machine paired with`,
  4401: (hostId) => `host ${hostId} does not know this machine anymore: pair it again`,
  4403: (hostId) => `the relay refused host ${hostId}'s key`,
  4404: (hostId) => `host ${hostId} is not connected to the relay: start doriface-host there`,
  4408: (hostId) => `host ${hostId} did not answer in time`,
  4429: () => "the relay is rate limiting this machine or that host: try again in a minute",
};

/** On the MCP stream 4401 has one more cause than an unknown device: the host's MCP switch is off. */
const MCP_REFUSED = (hostId: string): string =>
  `host ${hostId} refused the MCP session: run doriface-host mcp on there, or pair this machine again`;

function refusal(hostId: string, error: unknown, stream?: "mcp"): Error {
  const code = error instanceof Error ? closeCodeOf(error) : undefined;
  const worded =
    stream === "mcp" && code === CloseCode.UnknownDevice
      ? MCP_REFUSED
      : code === undefined
        ? undefined
        : REFUSALS[code];
  const message = worded?.(hostId);
  if (message === undefined) return error instanceof Error ? error : new Error(String(error));
  return new SecureLinkError(code, `${message} (${code})`, { cause: error });
}

const socketOf = (options: Pick<DialOptions, "createSocket">): { readonly createSocket?: CreateSocket } =>
  options.createSocket === undefined ? {} : { createSocket: options.createSocket };

const initiator = (host: KnownHost, device: KeyPair, pairing?: PairingSecret, shapeGzip?: boolean) =>
  ({
    role: "initiator",
    hostId: host.hostId,
    staticKey: rawStaticKey(device),
    remoteStatic: host.hostKey,
    pairing,
    recordBatching: true,
    shapeGzip: shapeGzip !== false,
  }) as const;

async function resolveHost(target: ConnectTarget, options: DialOptions): Promise<KnownHost> {
  const known = new KnownHosts(options.stateDir);
  if (target.kind === "host") {
    const host = known.get(target.hostId);
    if (host !== undefined) return host;
    throw new Error(
      `this machine has not paired with host ${target.hostId}: run doriface-host connect <pairing link or code> once`,
    );
  }
  // A name no host accepts is refused here, in its own words, before the relay is asked for anything.
  encodePairingHello(options.deviceName);
  const relayUrl = options.relayUrl ?? options.defaultRelayUrl;
  if (target.kind === "link") {
    const { hostId, noiseStaticPub, linkSecret } = target.link;
    const host = { hostId, hostKey: noiseStaticPub, relayUrl: options.relayUrl ?? target.link.relayUrl };
    const agent = target.link.agent === true;
    return pair(
      known,
      host,
      { mode: "link", linkSecret, name: options.deviceName, wait: true },
      options,
      undefined,
      agent,
    );
  }
  const record = await lookupPairSlot({ relayUrl, code: target.code });
  if (record === undefined) throw new Error("no host is pairing with this code on the relay: it may have expired");
  confirmFingerprint(options.fingerprint, record.noiseStaticPub);
  const host = { hostId: record.hostId, hostKey: record.noiseStaticPub, relayUrl };
  const pairing = { mode: "code", code: target.code, name: options.deviceName, wait: true } as const;
  return pair(known, host, pairing, options, pairSlotOf(target.code));
}

const FINGERPRINT_GROUPS = 4;

/** The typed fingerprint, normalized; refused without one, or with fewer than 4 groups, before anything is dialed. */
export function fingerprintGiven(given: string | undefined): string {
  const printed = "the fingerprint doriface-host pair printed on the host";
  if (given === undefined) {
    throw new Error(
      `a typed code needs --fingerprint: give at least the first ${FINGERPRINT_GROUPS} groups of ${printed}`,
    );
  }
  const typed = given.toUpperCase().replaceAll(/[\s-]/g, "");
  if (!/^[0-9A-F]+$/.test(typed) || typed.length < FINGERPRINT_GROUPS * 4) {
    throw new Error(`--fingerprint wants at least the first ${FINGERPRINT_GROUPS} groups of ${printed}`);
  }
  return typed;
}

/**
 * The relay's slot answer is untrusted; as in the web flow, the person confirms the host's fingerprint before the
 * code is used (pairing design D10). The bridge cannot ask, so the fingerprint comes in as an option.
 */
export function confirmFingerprint(given: string | undefined, hostKey: Uint8Array): void {
  const typed = fingerprintGiven(given);
  const actual = fingerprintOf(hostKey);
  if (!actual.replaceAll(" ", "").startsWith(typed)) {
    throw new Error(
      `the host on this code has fingerprint ${actual}, which does not match the one given: do not pair with it`,
    );
  }
}

/**
 * A pairing link or code for a host this machine already saved must not silently change what it trusts: a different
 * key or relay is named on stderr, and only --replace lets the pairing go on. Checked before dialing, so a refusal
 * spends no single-use link and writes nothing here or on the host, and again as the host is saved, in case another
 * pairing saved this hostId meanwhile.
 */
export function confirmReplacement(
  saved: KnownHost | undefined,
  offered: KnownHost,
  options: Pick<DialOptions, "log" | "replace">,
): void {
  if (saved === undefined) return;
  const changes = [
    ...(bytesEqual(saved.hostKey, offered.hostKey)
      ? []
      : [
          `host key changed for ${offered.hostId}: old fingerprint ${fingerprintOf(saved.hostKey)} -> new ${fingerprintOf(offered.hostKey)}`,
        ]),
    ...(saved.relayUrl === offered.relayUrl
      ? []
      : [`relay changed for ${offered.hostId}: ${saved.relayUrl} -> ${offered.relayUrl}`]),
  ];
  for (const change of changes) options.log(change);
  if (changes.length > 0 && options.replace !== true) {
    throw new Error(
      `refusing to replace the saved host ${offered.hostId}: check the change above, then run again with --replace`,
    );
  }
}

const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean =>
  a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);

/**
 * Waits for the host's answer to a confirmed pairing: its `hello`, sent once it stored this device. An agent's pairing
 * waits for an owner's approval (#2939), so it first says which code to compare and waits as long as the offer lives, not
 * the 10 s a hello otherwise gets; the host refuses it once the offer ends, and that refusal reads as one.
 */
export async function awaitPairingAnswer(
  secure: SecureLink,
  agent: boolean,
  log: (line: string) => void,
): Promise<void> {
  let waited = false;
  const opened = await openPairing(secure, {
    asks: agent,
    waitMs: PAIRING_TTL_MS,
    onWaiting: () => {
      waited = true;
      const who = agent ? "the owner to approve this agent in Doriterm" : "approval on the host";
      log(`Waiting for ${who}. Compare this code there: ${agentPairingCode(secure.handshakeHash)}`);
    },
  }).catch((error: unknown) => {
    if (waited && error instanceof Error && closeCodeOf(error) === CloseCode.UnknownDevice) {
      throw new Error(
        `the owner denied this ${agent ? "agent" : "device"}, or no one approved it before the invite ended: ask for a new invite`,
        {
          cause: error,
        },
      );
    }
    throw error;
  });
  opened.close();
}

/**
 * Runs the pairing session and saves the host only after it answered `hello`, which it does once it stored this
 * device, so the IK session that follows is admitted.
 */
async function pair(
  known: KnownHosts,
  host: KnownHost,
  pairing: PairingSecret,
  options: DialOptions,
  pairSlot?: string,
  agent = false,
): Promise<KnownHost> {
  const checked = known.get(host.hostId);
  confirmReplacement(checked, host, options);
  const secure = await new SuitePins(options.stateDir).dial(
    host.hostId,
    async (suite) => {
      const link = await connectRelayClient({
        relayUrl: host.relayUrl,
        hostId: host.hostId,
        ...socketOf(options),
        ...(options.traffic === undefined ? {} : { traffic: options.traffic }),
        ...(pairSlot === undefined ? {} : { pairSlot }),
        // One socket: the pairing session closes once the host stored this machine (#1418).
        bestOf: 1,
      });
      return secureLink(link, { ...initiator(host, options.device, pairing, options.shapeGzip), suite }).catch(
        (error: unknown) => {
          throw refusal(host.hostId, error);
        },
      );
    },
    (paired) => paired,
  );
  await awaitPairingAnswer(secure, agent, options.log);
  known.replace(host, checked, (saved) => confirmReplacement(saved, host, options));
  options.log(`paired with host ${host.hostId}, fingerprint ${fingerprintOf(host.hostKey)}`);
  options.log(`from now on: doriface-host connect ${host.hostId}`);
  return host;
}
