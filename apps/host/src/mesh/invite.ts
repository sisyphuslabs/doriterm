import { messageOf } from "@doriface/protocol";
import { base64urlDecode, base64urlEncode, CloseCode, fingerprintOf, type HostIdentity } from "@doriface/crypto";
import { type CardBody, checkName, type Signed, type View, verifyCard, viewOf } from "@doriface/mesh";
import { byDeadline, joinCode, joinCommit, JoinRefused, MeshProtocolError } from "@doriface/mesh/join";
import { type PlanPolicy, requireWithin } from "@doriface/policy";
import type { MeshCandidate, MeshStore, OwnCard } from "../state/mesh.ts";
import type { MeshFile } from "../state/mesh-file.ts";
import { AuthorizeIndex, indexOf } from "../state/authorize-index.ts";
import { clientDeviceCount, isRejoin } from "./admission.ts";
import { announceChange } from "./announce.ts";
import { admissionRefusal, NOT_ASKED, type Readiness } from "./format-readiness.ts";
import { type MeshLines, recordLines } from "./lines.ts";
import { checkFloor, type CounterFloor } from "./merge.ts";
import type { PendingJoin, PendingJoins } from "./pending-joins.ts";
import type { DeviceStore } from "../state/devices.ts";
import { passFor, type UnaskedPass } from "../state/first-device.ts";
import { finishJoin, type JoinResumes } from "./join-resumes.ts";

export interface InviteDeps {
  readonly identity: HostIdentity;
  readonly mesh: MeshStore;
  readonly pending: PendingJoins;
  readonly resumes: JoinResumes;
  readonly devices: DeviceStore;
  readonly handshakeHash: Uint8Array;
  /** Spends the original pairing claim on the first card that may go on, rather than on the handshake. */
  readonly spend: () => boolean;
  /** This host's own card fields, for the found it writes when it has no mesh yet. */
  readonly own: () => Promise<OwnCard>;
  /** The offer's expiry: a pending join expires with it. */
  readonly expiresAt: number;
  /** The highest claim a peer's `hello` holds on this host's counter: the admit is not signed below it (10.1). */
  readonly floor: () => CounterFloor | undefined;
  /** The plan this host runs under: its `machines` limit narrows what the protocol admits, and never widens it. */
  readonly policy: PlanPolicy;
  /**
   * Whether every machine left in the mesh has shown it reads the format a client admission needs (design of #942).
   * `records` and `view`: the mesh.json records an admission is written over and the transaction's view of them, so the
   * roster is the one on disk (#1436) and is not evaluated twice (#2263).
   */
  readonly formatReady?: ((records?: readonly Signed[], view?: View) => Readiness) | undefined;
  /** Announces a committed client admission even if its original transport has disconnected. */
  readonly changed?: (() => void) | undefined;
  readonly log: (line: string) => void;
}

export { byDeadline, JoinRefused };

const nonce = (): string => base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

/** An existing mesh wins; otherwise first joins share a candidate until their decisions settle. */
async function meshFor(deps: InviteDeps): Promise<{
  file: MeshFile;
  candidate?: MeshCandidate;
  release: () => void;
}> {
  const file = deps.mesh.read();
  if (file !== undefined) return { file, release: () => {} };
  const own = await deps.own();
  if (!checkName(own.name)) throw new JoinRefused(`this host's name "${own.name}" is not a valid mesh name`);
  const current = deps.mesh.read();
  if (current !== undefined) return { file: current, release: () => {} };
  const prepared = deps.mesh.prepareFound(deps.identity, own);
  return { ...prepared, file: prepared.candidate.file };
}

/** Section 4.4 step 3: the card must be for exactly this offer and bound to the Noise key that just proved itself. */
function checkCard(
  signed: Signed,
  offer: { mesh: string; inviter: string; nonce: string },
  peer: Uint8Array,
): CardBody {
  const card = verifyCard(signed);
  if (card === undefined) throw new JoinRefused("the card does not verify");
  if (card.mesh !== offer.mesh || card.inviter !== offer.inviter || card.nonce !== offer.nonce) {
    throw new JoinRefused("the card is not for this offer");
  }
  if (card.noisePub !== base64urlEncode(peer)) throw new JoinRefused("the card's Noise key is not the session's");
  if (card.kind === "client" && card.devicePub !== card.noisePub) {
    throw new JoinRefused("the client's device key is not the session's");
  }
  return card;
}

function sendWelcome(lines: MeshLines, records: readonly Signed[], meshId: string): void {
  for (const line of recordLines(records)) lines.send(line);
  lines.send({ t: "done", mesh: meshId });
}

/**
 * Section 4.4 step 4, in one mesh.json transaction: admits the card unless its key became a member while the join
 * waited (then the welcome only, step 3), refuses what step 3 refuses as it stands now (a twin, a member with another
 * key) and a plan limit reached meanwhile, and returns the records to welcome.
 */
function admit(
  deps: InviteDeps,
  meshId: string,
  inviter: string,
  card: CardBody,
  signed: Signed,
  candidate?: MeshCandidate,
  /**
   * Set for a machine nobody is asked about, and asked again in the transaction that admits it, so of two at once one is the
   * first. The owner is told afterwards: this machine shows the member as new.
   */
  decide?: () => UnaskedPass | undefined,
): readonly Signed[] {
  const refusal = admissionRefusal(card.kind, deps.formatReady?.() ?? NOT_ASKED);
  if (refusal !== undefined) throw new JoinRefused(refusal);
  const records = deps.mesh.transact(
    (tx) => {
      if (Date.now() >= deps.expiresAt) throw new JoinRefused("the offer expired before the admit was signed");
      const index = deps.mesh.authorizeIndex() ?? new AuthorizeIndex(indexOf(tx.records, tx.view(), 0));
      if (isRejoin(index, card, tx.records)) return tx.records;
      if (decide !== undefined && decide() === undefined) throw new JoinRefused(NOT_FIRST_ANY_MORE);
      const client = card.kind === "client";
      // Only a client admission waits on the format, so a machine card never asks (#2263).
      const inTx = client
        ? admissionRefusal(card.kind, deps.formatReady?.(tx.records, tx.view()) ?? NOT_ASKED)
        : undefined;
      if (inTx !== undefined) throw new JoinRefused(inTx);
      const joining = client
        ? clientDeviceCount(index, deps.devices, inviter) -
          (deps.devices.list().some((device) => device.clientStaticPub === card.devicePub) ? 1 : 0)
        : index.machineCount;
      const room = requireWithin(deps.policy, client ? "devices" : "machines", joining);
      if (!room.allowed) throw new JoinRefused(room.message);
      checkFloor(tx.records, inviter, deps.floor());
      const admission = tx.sign(deps.identity, (n, prev) => ({
        v: 2,
        mesh: meshId,
        type: "admit",
        by: inviter,
        n,
        prev,
        subject: { card: signed },
      }));
      if (decide !== undefined) tx.unasked(admission);
      deps.log(
        `mesh: admitted "${card.name}" ${card.hostId}, fingerprint ${fingerprintOf(base64urlDecode(card.noisePub))}`,
      );
      return tx.records;
    },
    undefined,
    candidate,
  );
  if (card.kind === "client") announceChange(deps);
  else deps.log(`mesh: New machine "${card.name}" joined your mesh`);
  return records;
}

/** Another device or machine came in between this machine's offer and its card. */
const NOT_FIRST_ANY_MORE = "another device was connected first, so this one needs the owner: ask for a new invite";

/**
 * The inviting member's side of a join (sections 4.3 and 4.4), on a session the mesh offer admitted: offer, card
 * (before the offer expires), the confirmation, the admit, then the welcome. A refusal sends `refused` and closes 4401;
 * otherwise the join's parser lets go of the session, which stays open for sync. Resolves with the admitted card.
 */
export async function serveJoin(lines: MeshLines, peerStatic: Uint8Array, deps: InviteDeps): Promise<CardBody> {
  let release: (() => void) | undefined;
  let decisionOwnsCandidate = false;
  try {
    const prepared = await meshFor(deps);
    release = prepared.release;
    const meshId = prepared.file.meshId;
    const Ni = crypto.getRandomValues(new Uint8Array(32));
    const way = deps.pending.auto();
    const decide = (): UnaskedPass | undefined =>
      way === undefined ? undefined : passFor(way, deps.devices, deps.mesh);
    // Asked now, as the invite is claimed: what is connected may have changed since it was opened.
    const asks = deps.devices.whileFree(decide) === undefined;
    if (asks && way !== undefined)
      deps.log("mesh: asking the owner about this machine: it is not certain to be the first");
    const commit = asks ? joinCommit(deps.handshakeHash, Ni) : undefined;
    const offer = { mesh: meshId, inviter: base64urlEncode(deps.identity.sign.publicKey), nonce: nonce(), commit };
    lines.send({ t: "offer", ...offer });
    const reply = await byDeadline(lines.next(), deps.expiresAt, "the offer expired before the card arrived");
    lines.expect("refused");
    if (reply.t !== "card") throw new JoinRefused(`expected a card, got ${reply.t}`);
    if (lines.closed !== undefined) throw lines.closed;
    const card = checkCard(reply, offer, peerStatic);
    if (card.kind === "client" && commit === undefined) {
      throw new JoinRefused("this invite is for a machine; ask for an invite for a browser");
    }
    if (commit !== undefined && reply.sas === undefined) {
      throw new JoinRefused(
        "this machine's doriface-host is too old to join on an invite that asks: update it, or use the one-line command on the Computer tab of Connect a device",
      );
    }
    // Spent by the first card that may go on, with nothing awaited since it was judged: a card refused above leaves the
    // invite good for another machine, and its session has ended.
    if (!deps.spend()) throw new JoinRefused("this invite was used");
    const index =
      deps.mesh.authorizeIndex() ??
      new AuthorizeIndex(indexOf(prepared.file.records, viewOf(prepared.file.records), 0));
    isRejoin(index, card, prepared.file.records);
    if (commit === undefined) {
      sendWelcome(lines, admit(deps, meshId, offer.inviter, card, reply, prepared.candidate, decide), meshId);
      deps.log(`mesh: nobody was asked about "${card.name}" (${way})`);
      deps.pending.admitted({ name: card.name, hostId: card.hostId, expiresAt: deps.expiresAt });
      lines.detach();
      return card;
    }
    const client = card.kind === "client";
    const count = client
      ? clientDeviceCount(index, deps.devices, offer.inviter) -
        (deps.devices.list().some((device) => device.clientStaticPub === card.devicePub) ? 1 : 0)
      : index.machineCount;
    const room = requireWithin(deps.policy, client ? "devices" : "machines", count);
    if (!room.allowed) throw new JoinRefused(room.message);
    const refusal = admissionRefusal(card.kind, deps.formatReady?.() ?? NOT_ASKED);
    if (refusal !== undefined) throw new JoinRefused(refusal);
    const fingerprint = fingerprintOf(base64urlDecode(card.noisePub));
    if (reply.sas === undefined) throw new JoinRefused("the card needs a join contribution");
    const join: PendingJoin = {
      nonce: offer.nonce,
      name: card.name,
      hostId: card.hostId,
      fingerprint,
      noisePub: card.noisePub,
      kind: card.kind === "client" ? ("client" as const) : ("machine" as const),
      expiresAt: deps.expiresAt,
      code: joinCode(deps.handshakeHash, Ni, base64urlDecode(reply.sas)),
      joinerConfirmed: false,
    };
    const welcome = deps.pending
      .ask(join)
      .then((decision) => {
        if (decision !== "approved") throw new JoinRefused(`the join was ${decision} on the inviting member`);
        const records = admit(
          deps,
          meshId,
          offer.inviter,
          card,
          { body: reply.body, sig: reply.sig },
          prepared.candidate,
        );
        deps.pending.admitted(join);
        return records;
      })
      .finally(release);
    decisionOwnsCandidate = true;
    const resumable = { join, card, Ni: base64urlEncode(Ni), welcome, records: () => deps.mesh.read()?.records ?? [] };
    deps.resumes.keep(resumable);
    await finishJoin(lines, resumable, deps.pending);
    return card;
  } catch (error) {
    const failure =
      lines.closed instanceof MeshProtocolError
        ? new JoinRefused(`the session closed before the join was decided: ${lines.closed.message}`)
        : error;
    const reason = messageOf(failure);
    deps.log(`mesh: close code=4401 source=invite: ${reason}`);
    lines.refuse(CloseCode.UnknownDevice, reason);
    throw failure;
  } finally {
    if (!decisionOwnsCandidate) release?.();
  }
}
