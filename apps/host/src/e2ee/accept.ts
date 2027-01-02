import { messageOf } from "@doriface/protocol";
import {
  type Authorization,
  base64urlEncode,
  type ByteLink,
  type ClientHello,
  CloseCode,
  closeCodeOf,
  type HostIdentity,
  type HostSuite,
  rawStaticKey,
  type SecureLink,
  secureLink,
  type SecureSession,
  SessionKind,
} from "@doriface/crypto";
import { HELLO_REQUEST_LINE, PAIRING_OUTDATED_LINE, pairingRefusedLine, pairingWaitLine } from "@doriface/client";
import type { SessionClass } from "@doriface/relay-client";
import { type PlanPolicy, requireFeature, requireWithin } from "@doriface/policy";
import type { AuthorizeIndex } from "../state/authorize-index.ts";
import { REMOVED_READING } from "../mesh/roster-removal.ts";
import type { DeviceStore } from "../state/devices.ts";
import type { McpSwitch } from "../state/mcp-switch.ts";
import type { MeshStore } from "../state/mesh.ts";
import { type ClaimRefusal, JOIN_ON_DEVICE_OFFER, type PairingClaim, type PairingStore } from "../state/pairing.ts";
import type { HostEvents } from "../telemetry/host-events.ts";
import { type Admission, admitPairing, approveDevice, keyRefusal, type PairingApprovals } from "./admit.ts";
import { authorizationOf, handshakeRefusalLine, sessionPeer } from "./authorize.ts";
import { logRetired, reportPairing } from "./pairing-report.ts";
import type { PreparedHello } from "./prepared-hello.ts";
import { rememberClass, sessionClassOf } from "./session-class.ts";
import { rememberSuite, suiteRefusal, type SuitePolicy } from "./suite-policy.ts";
import { passFor, type UnaskedPass, type UnaskedWay } from "../state/first-device.ts";

/**
 * Where a session arrived: the direct listener, or a relay session (`openSlot` is the slot a `?pair` session named).
 * `classify` hears who a relay session serves before the host answers it, which its admission at the cap needs (#3488).
 */
export type E2eeTransport =
  | { readonly kind: "lan" }
  | {
      readonly kind: "relay";
      readonly openSlot?: string | undefined;
      readonly classify?: ((sessionClass: SessionClass) => void) | undefined;
    };

export interface E2eeDeps {
  readonly identity: HostIdentity;
  readonly devices: DeviceStore;
  readonly mcp?: McpSwitch | undefined;
  readonly pairing: PairingStore;
  /** The mesh membership, when this host keeps one; its authorize index is consulted before the devices. */
  readonly mesh?: MeshStore | undefined;
  readonly resumeKey?: ((key: string) => boolean) | undefined;
  /** Whether a removed member's key already holds its one roster session (#1493). */
  readonly removedRosterHeld?: ((key: string) => boolean) | undefined;
  readonly log: (line: string) => void;
  /** IP-literal LAN URLs of this host's `/v1/e2ee`, sent to clients in message 2. */
  readonly lanUrls: readonly string[];
  /** For tests: messages per direction between rekeys. */
  readonly rekeyInterval?: number | undefined;
  /** Offer and echo the HC reply-shape compression (`"gzShape":1`, contract v1.17); absent means on. */
  readonly shapeGzip?: boolean | undefined;
  /** The plan this host runs under: it narrows pairing, paired devices and open sessions. */
  readonly policy: PlanPolicy;
  /** How many sessions this host serves now, for a plan's concurrent-session limit. */
  /** Sessions served now for a plan's limit; `replacing` is a workspace session's key, whose waiting sessions it may replace. */
  readonly live: { readonly count: (replacing?: string) => number };
  /** Answers an early hello before key confirmation (#1271); absent, every hello waits. */
  readonly preparedHello?: Pick<PreparedHello, "answer"> | undefined;
  /** Where an agent offer's pairing waits for an owner's approval (#2939); absent, such a pairing is refused. */
  readonly approvals?: PairingApprovals | undefined;
  /**
   * The hybrid key exchange (contract v1.14): the host's suite (undefined while its key file is refused) and who may
   * still use X25519; absent, X25519 only.
   */
  readonly suite?: (SuitePolicy & { readonly hostSuite: () => HostSuite | undefined }) | undefined;
  /** Records how each device pairing ended. */
  readonly events?: Pick<HostEvents, "pairingAttempted"> | undefined;
}

/** Settles when the session closes, whoever closes it. */
const closedOf = (secure: SecureLink): Promise<void> =>
  new Promise((resolve) => {
    secure.onClose(() => resolve());
  });

const refuse = (closeCode: number, reason: string): Authorization => ({ accept: false, closeCode, reason });

/**
 * A typed code does not say which offer it opens, so a joiner reads the refusal of its typed-code join: 4401 means the
 * code opens a device pairing (it pairs as a device instead), and every other 4401 of that join goes out as 4411, so the
 * joiner keeps its own words for a used, expired or replaced invite (#1492). Older hosts send 4401 for all of them.
 */
const typedJoinVerdict = (verdict: Authorization): Authorization =>
  !verdict.accept && verdict.closeCode === CloseCode.UnknownDevice && verdict.reason !== JOIN_ON_DEVICE_OFFER
    ? { ...verdict, closeCode: CloseCode.MeshCodeRefused }
    : verdict;
const meshClaims = new WeakMap<SecureLink, PairingClaim>();

/** A mesh offer is spent by the first card that may go on: a joiner refused before that leaves it good. */
export function spendMeshOffer(secure: SecureLink): boolean {
  const claim = meshClaims.get(secure);
  meshClaims.delete(secure);
  return claim?.complete() === true;
}

const HELLO_LINE = new TextEncoder().encode(HELLO_REQUEST_LINE);

/**
 * The decision on a device that came on an offer opened without a question; undefined for an offer that asks. A script's is
 * the one way a device comes in like that: another one in the offer's file is no reason not to ask.
 */
const unaskedOf = (
  { unasked: way }: PairingClaim,
  { devices, mesh }: Pick<E2eeDeps, "devices" | "mesh">,
): (() => UnaskedPass | undefined) | undefined =>
  way === "script-device" ? () => passFor(way, devices, mesh) : undefined;

/** Why no owner was asked, as the log says it beside the device. */
const UNASKED_WORDS: Readonly<Record<UnaskedWay, string>> = {
  "script-device": " without asking: its offer was opened with pair --auto",
  "script-machine": " without asking: its offer was opened with mesh pair --auto",
};

/**
 * The one early payload this host may answer before the client confirms the keys: the exact framed hello every client
 * sends first, which names no core. Anything else waits for admission, as every byte after it does (#1271).
 */
const isHelloLine = (early: Uint8Array): boolean =>
  early.byteLength === HELLO_LINE.byteLength && early.every((byte, index) => byte === HELLO_LINE[index]);

/** A withdrawal the plan caused: the person reads the plan's own words, and the host's log records them. */
const planRefusal = (deps: E2eeDeps, code: number, what: string, message: string): Authorization => {
  deps.log(`plan: refused ${what}: ${message}`);
  return refuse(code, message);
};

/**
 * Runs the responder handshake on a fresh session (contract v1.3 "Session kinds"). A session (0x01) admits only a
 * stored device, and never on a `?pair` relay session. A typed-code pairing (0x02) runs only on a relay session
 * opened with `?pair`, and reserves one of the offer's 10 attempts before anything is answered; a link pairing (0x03)
 * runs anywhere. Once the client confirmed the keys, a pairing burns the offer and stores the device. Every refusal
 * closes before the host has answered anything.
 */
export async function acceptE2ee(
  link: ByteLink,
  deps: E2eeDeps,
  transport: E2eeTransport,
): Promise<SecureSession | undefined> {
  let claim: PairingClaim | undefined;
  let asked: ClientHello | undefined;
  let deviceName = "";
  let sessionClass: SessionClass | undefined;
  const classified = (found: SessionClass | undefined): void => {
    sessionClass = found;
    if (found !== undefined && transport.kind === "relay") transport.classify?.(found);
  };
  const pairSession = transport.kind === "relay" && transport.openSlot !== undefined;
  const claimWith = (claimed: () => PairingClaim | ClaimRefusal): Authorization => {
    let result: PairingClaim | ClaimRefusal;
    try {
      result = claimed();
    } catch (error) {
      return refuse(1011, `cannot record the pairing attempt: ${String(error)}`);
    }
    if ("refused" in result) return refuse(result.refused, result.reason);
    claim = result;
    if (result.retiredCode) logRetired(deps);
    return { accept: true, secret: result.secret };
  };
  /** The plan's gate on adding a device: the plan carries pairing, and the host has room for one more. */
  const pairingRoom = (remoteStatic: Uint8Array, joiningMesh: boolean): Authorization | undefined => {
    const feature = requireFeature(deps.policy, "pairing");
    if (!feature.allowed) return planRefusal(deps, CloseCode.UnknownDevice, "a pairing", feature.message);
    // A mesh handshake does not identify the member kind. The card's admission owns its devices or machines gate.
    if (joiningMesh) return undefined;
    let paired: number;
    try {
      const key = base64urlEncode(remoteStatic);
      const devices = deps.devices.list();
      if (devices.some((device) => device.clientStaticPub === key)) return undefined;
      paired = devices.length;
    } catch (error) {
      return refuse(1011, `cannot read the paired devices: ${String(error)}`);
    }
    const room = requireWithin(deps.policy, "devices", paired);
    return room.allowed ? undefined : planRefusal(deps, CloseCode.UnknownDevice, "a pairing", room.message);
  };
  const authorize = (hello: ClientHello): Authorization => {
    deviceName = hello.name ?? "";
    const mesh = hello.stream === "mesh";
    if (hello.kind === SessionKind.Session) {
      if (pairSession) return refuse(CloseCode.UnknownDevice, "a ?pair session carries only pairing");
      if (hello.stream !== "mesh" && hello.stream !== "push") {
        // A workspace session may replace its own device's waiting ones at admission, so they are not counted against it.
        const replacing = hello.stream === undefined ? base64urlEncode(hello.remoteStatic) : undefined;
        const room = requireWithin(deps.policy, "sessions", deps.live.count(replacing));
        if (!room.allowed) return planRefusal(deps, CloseCode.RateLimited, "a session", room.message);
      }
      const index = meshIndex(deps);
      if ("refused" in index) return refuse(1011, index.refused);
      const { mcp } = deps;
      const peer = sessionPeer(
        hello.stream,
        hello.remoteStatic,
        index.index,
        deps.devices,
        mcp === undefined ? undefined : { enabled: () => mcp.enabled(), log: deps.log },
      );
      classified(sessionClassOf(peer));
      if (
        hello.stream === "roster" &&
        peer.kind === "refused" &&
        peer.reason === "unknown device" &&
        deps.resumeKey?.(base64urlEncode(hello.remoteStatic)) === true
      )
        return { accept: true };
      // A removed member's key may still read its own removal on the roster stream, and nothing else (design 10.3).
      if (
        hello.stream === "roster" &&
        peer.kind === "refused" &&
        index.index?.removed(base64urlEncode(hello.remoteStatic)) === true
      ) {
        if (deps.removedRosterHeld?.(base64urlEncode(hello.remoteStatic)) === true)
          return refuse(CloseCode.RateLimited, REMOVED_READING);
        return { accept: true };
      }
      return authorizationOf(peer);
    }
    // A device pairing is a person's device; a mesh join may become either kind, which its card decides later.
    if (!mesh) classified("device");
    if (hello.kind === SessionKind.PairLink) {
      const room = pairingRoom(hello.remoteStatic, mesh);
      return room ?? claimWith(() => deps.pairing.claimLink(Date.now(), mesh));
    }
    if (transport.kind !== "relay" || transport.openSlot === undefined) {
      return refuse(CloseCode.UnknownDevice, "typed-code pairing runs over the relay with ?pair");
    }
    const openSlot = transport.openSlot;
    const verdict =
      pairingRoom(hello.remoteStatic, mesh) ?? claimWith(() => deps.pairing.claimCode(openSlot, Date.now(), mesh));
    return mesh ? typedJoinVerdict(verdict) : verdict;
  };
  let secure: SecureSession;
  try {
    secure = await secureLink(link, {
      role: "responder",
      hostId: deps.identity.hostId,
      staticKey: rawStaticKey(deps.identity.noise),
      authorize: (hello) => {
        asked = hello;
        const verdict = suiteRefusal(hello, deps.suite) ?? authorize(hello);
        if (!verdict.accept) reportPairing(deps, hello, { code: verdict.closeCode });
        if (
          !verdict.accept &&
          (verdict.closeCode === CloseCode.UnknownDevice || verdict.closeCode === CloseCode.MeshCodeRefused)
        ) {
          deps.log(handshakeRefusalLine(hello, verdict.reason, verdict.closeCode));
        }
        return verdict;
      },
      lanUrls: deps.lanUrls,
      rekeyInterval: deps.rekeyInterval,
      recordBatching: true,
      shapeGzip: deps.shapeGzip !== false,
      suite: deps.suite?.hostSuite(),
      answerEarly: (early, session) => {
        if (isHelloLine(early)) deps.preparedHello?.answer(session);
      },
    });
  } catch (error) {
    // A pairing accepted at its hello whose handshake then failed: a wrong code or secret, or a peer that went quiet.
    if (claim !== undefined && asked !== undefined)
      reportPairing(deps, asked, { code: error instanceof Error ? closeCodeOf(error) : undefined });
    deps.log(`e2ee handshake refused: ${messageOf(error)}`);
    return undefined;
  }
  if (secure.kind !== SessionKind.Session && secure.stream === "mesh") {
    if (claim === undefined) {
      deps.log("e2ee: close code=4401 source=mesh-pairing: no mesh pairing claim");
      secure.close(CloseCode.UnknownDevice, "no mesh pairing claim");
      return undefined;
    }
    meshClaims.set(secure, claim);
    deps.log(`mesh join from "${deviceName}"`);
  } else if (secure.kind !== SessionKind.Session) {
    const index = meshIndex(deps);
    const decide = claim === undefined || claim.agent ? undefined : unaskedOf(claim, deps);
    // Asked now, as the invite is claimed: what is connected may have changed since it was opened.
    const passes = decide !== undefined && deps.devices.whileFree(decide) !== undefined;
    let admitted: Admission | undefined =
      claim === undefined || "refused" in index ? REFUSED_CLAIM : keyRefusal(index.index, secure.remoteStatic);
    if (admitted === undefined && claim !== undefined && decide !== undefined && passes && !("refused" in index))
      admitted = admitPairing(claim, deps.devices, secure.remoteStatic, deviceName, decide, index.index, deps.policy);
    const unasked = admitted === undefined ? undefined : claim?.unasked;
    if (admitted === undefined && claim !== undefined && !("refused" in index)) {
      if (decide !== undefined)
        deps.log(`asking the owner about "${deviceName}": it is not certain to be the first device`);
      admitted = await approveDevice(
        {
          claim,
          spent: passes,
          via: transport.kind,
          waits: asked?.wait === true,
          waiting: (waitMs) => secure.send(pairingWaitLine(waitMs)),
          outdated: () => secure.send(PAIRING_OUTDATED_LINE),
          refused: (reason) => secure.send(pairingRefusedLine(reason)),
          approvals: deps.approvals,
          handshakeHash: secure.handshakeHash,
          clientStatic: secure.remoteStatic,
          name: deviceName,
          closed: closedOf(secure),
        },
        deps.devices,
        index.index,
        deps.policy,
      );
    }
    admitted ??= REFUSED_CLAIM;
    if (!admitted.ok) {
      reportPairing(deps, secure, { code: admitted.code });
      deps.log(`e2ee: close code=${admitted.code} source=pairing-admission: ${admitted.reason}`);
      secure.close(admitted.code, admitted.reason);
      return undefined;
    }
    reportPairing(deps, secure, undefined);
    if (unasked !== undefined) deps.log(`nobody was asked about "${deviceName}" (${unasked})`);
    deps.log(`paired device "${deviceName}"${unasked === undefined ? "" : UNASKED_WORDS[unasked]}`);
  }
  rememberSuite(secure, deps.suite);
  rememberClass(secure, sessionClass);
  return secure;
}

/** The mesh's authorize index (never an evaluation), or why it cannot be read. */
function meshIndex(deps: E2eeDeps): { readonly index: AuthorizeIndex | undefined } | { readonly refused: string } {
  try {
    return { index: deps.mesh?.authorizeIndex() };
  } catch (error) {
    deps.log(`cannot read the mesh state: ${String(error)}`);
    return { refused: "cannot read the mesh state" };
  }
}

const REFUSED_CLAIM: Admission = { ok: false, code: CloseCode.UnknownDevice, reason: "no pairing claim" };

export const REVOKED = { code: CloseCode.UnknownDevice, reason: "device revoked" } as const;
