import {
  base64urlEncode,
  type HostIdentity,
  type ClientSuite,
  type PairingSecret,
  rawStaticKey,
  type SecureLink,
  secureLink,
} from "@doriface/crypto";
import { checkName } from "@doriface/mesh";
import {
  connectRelayClient,
  type CreateSocket,
  lookupPairSlot,
  pairSlotOf,
  type RelayProofs,
  type TrafficClass,
} from "@doriface/relay-client";
import { withPassRetry } from "../relay/pass-retry.ts";
import type { RelayUsage } from "../relay/relay-usage.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { confirmFingerprint, fingerprintGiven } from "../connect/dial.ts";
import type { ConnectTarget } from "../connect/target.ts";
import { loadDeviceKey } from "../state/known-hosts.ts";
import { MeshStore } from "../state/mesh.ts";
import { PairingStore } from "../state/pairing.ts";
import { SuitePins } from "../state/suite-pins.ts";
import { type JoinTarget, type MeshInvite, meshInviteOf } from "@doriface/mesh/join";
import { JoinRefused } from "./invite.ts";
import { JOINER_EXPECTS, MeshLines } from "./lines.ts";
import { JOIN_DEADLINE_MS, runJoiner } from "./join.ts";

export interface JoinOptions {
  readonly stateDir: string;
  readonly identity: HostIdentity;
  readonly target: ConnectTarget;
  /** With a typed code: at least the first 4 groups of the inviting member's fingerprint. */
  readonly fingerprint: string | undefined;
  /** This host's mesh name (herdr's machine-name rule) and herdr core id, for its card. */
  readonly name: string;
  readonly hcId: string;
  /** Skips the link's interactive confirmation; never a typed code's fingerprint. */
  readonly yes: boolean;
  readonly ask?: boolean | undefined;
  readonly confirm: (question: string) => Promise<boolean>;
  readonly relayUrl: string | undefined;
  /** Where a typed code is looked up when the request names no relay; undefined for a host with no uplink. */
  readonly defaultRelayUrl: string | undefined;
  readonly createSocket?: CreateSocket | undefined;
  /** This host's relay passes (contract v1.6): the pairing dial to the inviter carries a proof. */
  readonly proofs?: RelayProofs | undefined;
  readonly traffic?: TrafficClass | undefined;
  /** Counts the join's bytes through the inviter's relay with this host's own relay usage (#3489). */
  readonly usage?: Pick<RelayUsage, "metered"> | undefined;
  /** The join withdrew this host's own mesh offer: the running host expires its pending joins and frees its slot. */
  readonly offerWithdrawn?: (() => void) | undefined;
  readonly log: (line: string) => void;
}

export interface Joined {
  readonly meshId: string;
  readonly hostId: string;
  /** The session the join ran on; it stays open as a sync session. */
  readonly secure: SecureLink;
  readonly lines: MeshLines;
  /** The join withdrew this host's own open mesh offer (#1301), which its caller is told. */
  readonly withdrewOffer: boolean;
}

interface Inviter {
  readonly hostId: string;
  readonly hostKey: Uint8Array;
  readonly relayUrl: string;
  readonly pairing: PairingSecret;
  readonly pairSlot?: string;
}

/** Added to a join's failure once the join withdrew this host's own mesh offer, so its caller knows the offer is gone. */
export const OFFER_WITHDRAWN =
  "This host's own mesh invite was withdrawn for this join: run mesh pair to open a new one";

const joinTargetOf = (target: ConnectTarget): JoinTarget =>
  target.kind === "link" ? { kind: "link", mesh: target.link.mesh === true } : { kind: target.kind };

/**
 * Section 4.2 step 2: every refusal that needs no network, checked before anything is dialed; the device/mesh split
 * itself is the shared joiner's (`meshInviteOf`), so the host and the browser refuse in the same words.
 */
async function refuseEarly(options: JoinOptions): Promise<MeshInvite> {
  const mesh = new MeshStore(options.stateDir, { log: options.log }).read();
  if (mesh !== undefined) throw new JoinRefused(`this host is in mesh ${mesh.meshId} already: run mesh leave first`);
  if (!checkName(options.name)) throw new JoinRefused(`"${options.name}" is not a valid mesh name`);
  const { target } = options;
  const invite = meshInviteOf(joinTargetOf(target));
  if (options.fingerprint !== undefined) fingerprintGiven(options.fingerprint);
  if (target.kind === "link" && options.fingerprint !== undefined) {
    confirmFingerprint(options.fingerprint, target.link.noiseStaticPub);
  }
  return invite;
}

async function inviterOf(options: JoinOptions): Promise<Inviter> {
  const { target, name } = options;
  if (target.kind === "link") {
    const { hostId, noiseStaticPub, linkSecret } = target.link;
    const relayUrl = options.relayUrl ?? target.link.relayUrl;
    return { hostId, hostKey: noiseStaticPub, relayUrl, pairing: { mode: "link", linkSecret, name } };
  }
  if (target.kind !== "code") throw new JoinRefused("mesh join takes a mesh pairing link or code");
  const relayUrl = options.relayUrl ?? options.defaultRelayUrl;
  // Never the release relay for a host that keeps no uplink (--no-relay): it names the relay to look the code up on.
  if (relayUrl === undefined)
    throw new JoinRefused("this host keeps no relay uplink: name the relay to look the code up on with --relay");
  const record = await lookupPairSlot({ relayUrl, code: target.code });
  if (record === undefined) throw new JoinRefused("no host is offering this code on the relay: it may have expired");
  if (options.fingerprint !== undefined) confirmFingerprint(options.fingerprint, record.noiseStaticPub);
  const pairing = { mode: "code", code: target.code, name } as const;
  return {
    hostId: record.hostId,
    hostKey: record.noiseStaticPub,
    relayUrl,
    pairing,
    pairSlot: pairSlotOf(target.code),
  };
}

/**
 * Joins a mesh by pairing with one member (section 4.2): refusals first, then the pairing handshake as initiator with
 * this host's own Noise key and `stream: "mesh"`, then the join exchange. Stores the welcome only once it checked out.
 * A host cannot invite into its own mesh while it joins another, so a join that passed its refusals withdraws this
 * host's own open mesh offer before it dials (#1301).
 */
export async function joinMesh(options: JoinOptions): Promise<Joined> {
  // Before any network step: a join over a mesh.json nobody can read would be admitted and then fail here (#2951).
  const unreadable = new MeshStore(options.stateDir, { log: options.log }).unreadable();
  if (unreadable !== undefined) throw new JoinRefused(unreadable);
  const invite = await refuseEarly(options);
  const inviter = await inviterOf(options);
  if (inviter.hostId === options.identity.hostId) {
    throw new JoinRefused("this invite is this host's own: run mesh join on the machine that joins");
  }
  const withdrewOffer = new PairingStore(options.stateDir).withdrawMesh();
  if (!withdrewOffer) return { ...(await dialAndJoin(options, invite, inviter)), withdrewOffer };
  options.log("mesh: withdrew this host's own mesh offer to join another mesh");
  options.offerWithdrawn?.();
  try {
    return { ...(await dialAndJoin(options, invite, inviter)), withdrewOffer };
  } catch (error) {
    // The offer stays withdrawn: reopening it would hand out an invite the person may no longer want (#2136).
    const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");
    throw new JoinRefused(`${reason}. ${OFFER_WITHDRAWN}`, { cause: error });
  }
}

/** The pairing handshake with the inviting member, then the join exchange; stores the welcome once it checked out. */
async function dialAndJoin(
  options: JoinOptions,
  invite: MeshInvite,
  inviter: Inviter,
): Promise<Omit<Joined, "withdrewOffer">> {
  const dialInviter = async (suite: ClientSuite) => {
    const link = await connectRelayClient({
      relayUrl: inviter.relayUrl,
      hostId: inviter.hostId,
      ...(options.createSocket === undefined ? {} : { createSocket: options.createSocket }),
      ...(options.proofs === undefined ? {} : { proofs: options.proofs }),
      ...(options.traffic === undefined ? {} : { traffic: options.traffic }),
      ...(inviter.pairSlot === undefined ? {} : { pairSlot: inviter.pairSlot }),
      // One socket: the join ceremony closes once the welcome is stored (#1418).
      bestOf: 1,
    });
    const joinPeer = { peer: base64urlEncode(inviter.hostKey), kind: "mesh" };
    return secureLink(options.usage?.metered(link, joinPeer, inviter.relayUrl) ?? link, {
      role: "initiator",
      hostId: inviter.hostId,
      staticKey: rawStaticKey(options.identity.noise),
      remoteStatic: inviter.hostKey,
      pairing: inviter.pairing,
      stream: "mesh",
      suite,
    });
  };
  // A 4412 comes from the relay before the inviter sees anything, so the redial spends no pairing attempt.
  const secure = await new SuitePins(options.stateDir).dial(
    inviter.hostId,
    (suite) => withPassRetry(() => dialInviter(suite), options.proofs, inviter.relayUrl),
    (dialed) => dialed,
  );
  const deadline = Date.now() + JOIN_DEADLINE_MS;
  const lines = new MeshLines(secure, JOINER_EXPECTS);
  const hasDevice = existsSync(join(options.stateDir, "device-key.json"));
  const devicePub = hasDevice ? base64urlEncode(loadDeviceKey(options.stateDir).publicKey) : undefined;
  const own = { name: options.name, hcId: options.hcId, ...(devicePub === undefined ? {} : { devicePub }) };
  const mesh = new MeshStore(options.stateDir, {
    log: options.log,
    self: base64urlEncode(options.identity.sign.publicKey),
  });
  const dialed = { hostId: inviter.hostId, noisePub: inviter.hostKey };
  const meshId = await runJoiner(lines, {
    invite,
    identity: options.identity,
    mesh,
    own,
    dialed,
    deadline,
    log: options.log,
    handshakeHash: secure.handshakeHash,
    yes: options.yes,
    confirm: options.ask === true ? options.confirm : undefined,
  });
  return { meshId, hostId: inviter.hostId, secure, lines };
}
