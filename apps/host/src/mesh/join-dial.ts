import {
  base64urlEncode,
  CloseCode,
  closeCodeOf,
  type HostIdentity,
  type ClientSuite,
  type PairingSecret,
  rawStaticKey,
  type SecureLink,
  secureLink,
} from "@doriface/crypto";
import { checkName } from "@doriface/mesh";
import { meshLeaveWords, messageOf } from "@doriface/protocol";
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
import { defaultStateDir } from "../state/files.ts";
import type { AuthorizeIndex } from "../state/authorize-index.ts";
import { runsFromSource } from "./program.ts";
import { powerShellQuote, shellQuote } from "./via.ts";
import { confirmFingerprint, fingerprintGiven } from "../connect/dial.ts";
import type { ConnectTarget } from "../connect/target.ts";
import { loadDeviceKey } from "../state/known-hosts.ts";
import { MeshStore } from "../state/mesh.ts";
import { PairingStore } from "../state/pairing.ts";
import { SuitePins } from "../state/suite-pins.ts";
import { type JoinTarget, type MeshInvite, meshInviteOf } from "@doriface/mesh/join";
import { InMeshRefused } from "./in-mesh-refused.ts";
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

/** A link whose offer ended, in words and with what to do: the handshake itself only says that it failed (#5398). */
export const LINK_ENDED =
  "This invite no longer works: it was used, has expired, or a newer one replaced it. Open a new invite on the computer you are joining, and use that one";

/**
 * The inviter keeps one offer. With none open it refuses a link as unknown; with a newer one open, the link's secret is
 * not that offer's, so the handshake fails.
 */
function linkRefusal(error: unknown): unknown {
  const code = error instanceof Error ? closeCodeOf(error) : undefined;
  return code === CloseCode.CryptoFailure || code === CloseCode.UnknownDevice
    ? new JoinRefused(LINK_ENDED, { cause: error })
    : error;
}

const joinTargetOf = (target: ConnectTarget): JoinTarget =>
  target.kind === "link" ? { kind: "link", mesh: target.link.mesh === true } : { kind: target.kind };

/** The mesh this host is in already with the member that made the invite, so joining it again changes nothing. */
export interface AlreadyJoined {
  readonly meshId: string;
  /** The inviting member's, as in `Joined`. */
  readonly hostId: string;
}

/**
 * Whether a machine invite is from a member of this host's own mesh (#5263): a join command run twice is then a success
 * that dials nobody. Undefined for every other invite, which `joinMesh` joins or refuses.
 */
export function alreadyJoined(
  options: Pick<JoinOptions, "stateDir" | "identity" | "target" | "log">,
): AlreadyJoined | undefined {
  const { target, identity } = options;
  if (target.kind !== "link" || target.link.mesh !== true || target.link.hostId === identity.hostId) return undefined;
  const store = new MeshStore(options.stateDir, { log: options.log });
  if (store.unreadable() !== undefined) return undefined;
  const meshId = store.read()?.meshId;
  const index = store.authorizeIndex();
  if (meshId === undefined || index === undefined) return undefined;
  const isMember = (noise: Uint8Array): boolean => index.member(base64urlEncode(noise)) !== undefined;
  return isMember(identity.noise.publicKey) && isMember(target.link.noiseStaticPub)
    ? { meshId, hostId: target.link.hostId }
    : undefined;
}

/**
 * The command that leaves this host's mesh, with the full path: a computer that only has the desktop app has no
 * doriface-host on its PATH (#5263). POSIX gets sh quoting; Windows gets a PowerShell command, with the call operator
 * `&` and literal single quotes, since its double quotes expand `$` and backticks.
 */
export function meshLeaveCommand(
  stateDir: string,
  platform: NodeJS.Platform = process.platform,
  program?: string,
): string {
  const named = program === undefined && runsFromSource();
  const resolved = program ?? (named ? "doriface-host" : process.execPath);
  const state =
    stateDir === defaultStateDir()
      ? ""
      : ` --state-dir ${platform === "win32" ? powerShellQuote(stateDir) : shellQuote(stateDir)}`;
  if (platform === "win32") return `& ${powerShellQuote(resolved)} mesh leave${state}`;
  return `${named ? resolved : shellQuote(resolved)} mesh leave${state}`;
}

/** The host's refusal for a join into a mesh it is in: its words, and the command that leaves that mesh as data (#5262). */
export interface InMeshRefusal {
  readonly message: string;
  readonly leave: string;
}

/**
 * A computer that runs its own terminals in the desktop app has a mesh of its own, made by the app without a question
 * (#3258), so "leave first" is news to the person (#5263). The host never leaves it by itself: a phone may be paired
 * there, and its vault is that mesh's alone. The refusal says what is in it and what to run, and carries that command
 * beside its words so the app never reads it from the text.
 */
export function inMeshAlready(
  meshId: string,
  index: AuthorizeIndex | undefined,
  stateDir: string,
  platform: NodeJS.Platform = process.platform,
): InMeshRefusal {
  const leave = meshLeaveCommand(stateDir, platform);
  if (index === undefined || index.machineCount > 1)
    return { message: `this host is in mesh ${meshId} already: run mesh leave first`, leave };
  const clients = index.clients().map((client) => client.name);
  const held = clients.length === 0 ? "" : `, used by ${clients.join(", ")}`;
  return {
    message:
      `this computer has a mesh of its own already${held}. ${meshLeaveWords(platform === "win32").joinAgain} ${leave}\n` +
      "Phones and browsers of its own mesh have to be paired again, and what its vault keeps, such as a voice key, is not carried over",
    leave,
  };
}

/**
 * Section 4.2 step 2: every refusal that needs no network, checked before anything is dialed; the device/mesh split
 * itself is the shared joiner's (`meshInviteOf`), so the host and the browser refuse in the same words.
 */
async function refuseEarly(options: JoinOptions): Promise<MeshInvite> {
  const store = new MeshStore(options.stateDir, { log: options.log });
  const mesh = store.read();
  if (mesh !== undefined) {
    const refusal = inMeshAlready(mesh.meshId, store.authorizeIndex(), options.stateDir);
    throw new InMeshRefused(refusal.message, refusal.leave);
  }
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
    const reason = messageOf(error).replace(/\.$/, "");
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
  const secure = await new SuitePins(options.stateDir)
    .dial(
      inviter.hostId,
      (suite) => withPassRetry(() => dialInviter(suite), options.proofs, inviter.relayUrl),
      (dialed) => dialed,
    )
    .catch((error: unknown) => {
      throw inviter.pairing.mode === "link" ? linkRefusal(error) : error;
    });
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
