import type { HcConnection } from "@doriface/client";
import { fingerprintOf } from "@doriface/crypto";
import { byDeadline, JoinRefused, meshInviteOf } from "@doriface/mesh/join";
import {
  type JsonValue,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  MESH_STATUS_DOC,
  type MeshPendingJoin,
  parseMeshOfferDoc,
  parseMeshStatus,
  parseSoloJoins,
  SOLO_JOINS_DOC,
} from "@doriface/protocol";
import type { MemberTarget } from "../connection/settings.ts";
import { parsePairingFragment, type PairingOffer } from "../pair/fragment.ts";
import { JOIN_ANCHOR_KEY, loadJoinAnchor } from "../pair/join-anchor.ts";
import { deviceStore } from "../storage/idb.ts";
import { askOnce, OFFER_ANSWER_MS, offerFor } from "../workspace/join-command.ts";
import { AdmissionEnded } from "./admission.ts";
import { memberIdentityOf } from "./identity.ts";
import { answeredIn, type HostOutcome } from "./mesh-reader.ts";
import { openBrowserJoin } from "./join.ts";
import { joinOnLink } from "./joiner.ts";
import { noteOwnJoin } from "./own-join.ts";
import type { RosterContext } from "./roster-client.ts";

/** How long this computer's host gets to show the device's pending join before the attempt gives up. */
export const APPROVE_MS = 60_000;

/** This computer's core documents, reached over the loopback socket the desktop app holds with the host's token. */
export interface DocCalls {
  get(name: string): Promise<{ readonly value: JsonValue; readonly version: number }>;
  set(name: string, value: JsonValue, version: number): Promise<unknown>;
  /** What `read` finds: read now, and again each time one of `names` changes on this core, until `ms` passes. */
  until<T>(names: readonly string[], read: () => Promise<T | undefined>, ms: number, late: string): Promise<T>;
}

export function docCallsOf(connection: HcConnection): DocCalls {
  return {
    get: (name) => connection.call("doc.get", { name }),
    set: (name, value, version) => connection.call("doc.set", { name, value, version }),
    async until<T>(names: readonly string[], read: () => Promise<T | undefined>, ms: number, late: string) {
      const feed = await connection.subscribe();
      const found = Promise.withResolvers<T>();
      const check = (): void =>
        void read().then((value) => (value === undefined ? undefined : found.resolve(value)), found.reject);
      feed.onSnapshot(check);
      feed.onEvent((event) => {
        if (event.type === "doc" && event.machine === undefined && names.includes(event.data.name)) check();
      });
      feed.onClose(() => found.reject(new JoinRefused("This computer's host closed the connection.")));
      check();
      try {
        return await byDeadline(found.promise, Date.now() + ms, late);
      } finally {
        feed.close();
      }
    },
  };
}

/**
 * Joins with `offer` as `context`'s identity into `context.bundle`; `confirm` answers the join code, given the nonce of
 * the offer this device's card answered (its join's id on the host).
 */
export type JoinWith = (
  offer: PairingOffer,
  context: RosterContext,
  confirm: (code: string, nonce: string) => Promise<boolean>,
) => Promise<void>;

/** This device's own join as its host lists it: the join's id, this device's card id and device key, and the code. */
export interface OwnJoin {
  readonly nonce: string;
  readonly hostId: string;
  readonly fingerprint: string;
  readonly code: string;
}

export function ownJoinOf(context: RosterContext, code: string, nonce: string): OwnJoin {
  const { card, device } = context.identity;
  return {
    nonce,
    hostId: memberIdentityOf(card, device.publicKey).hostId,
    fingerprint: fingerprintOf(device.publicKey),
    code,
  };
}

const isOwn = (held: MeshPendingJoin, own: OwnJoin): boolean =>
  held.kind === "client" &&
  held.nonce === own.nonce &&
  held.hostId === own.hostId &&
  held.fingerprint === own.fingerprint &&
  // A host that keeps the digits to itself shows none, and checks the ones this device sends with its approval.
  (held.code === undefined || held.code === own.code);

export interface ThisComputerDeps {
  readonly calls: DocCalls;
  /** The roster refresh of a member, over the relay to that machine's view key (`roster-refresh.ts`). */
  readonly refresh: (member: MemberTarget, context: RosterContext) => Promise<void>;
  /** Records which machine this computer's host is, so the selection names it (`contextOf`). */
  readonly adopt: (hostId: string) => void;
  readonly join?: JoinWith;
  readonly now?: () => number;
}

/** The offer requests this page wrote: an invite one of them opened may be replaced by the next attempt. */
const ownRequests = new Set<string>();

/**
 * Waits until this computer's host can take the join on its relay. A host in a mesh says so in its mesh status: nothing
 * is dialled until its uplink is up. A host in no mesh yet publishes no status at all; the invite it opens is what forms
 * its mesh on its relay, so that one is asked at once (a fresh desktop app, dev CI vault-own-mesh).
 */
const hostOnRelay = (calls: DocCalls): Promise<true> =>
  calls.until(
    [MESH_STATUS_DOC],
    async () => {
      const status = parseMeshStatus((await calls.get(MESH_STATUS_DOC)).value);
      return status === undefined || status.uplink?.state === "up" ? true : undefined;
    },
    APPROVE_MS,
    "This computer's host is not in a mesh on the relay yet.",
  );

async function ownInvite(calls: DocCalls, now: () => number): Promise<PairingOffer> {
  const held = parseMeshOfferDoc((await calls.get(MESH_OFFER_DOC)).value);
  if (held !== undefined && "link" in held && held.expiresAt > now() && !ownRequests.has(held.request)) {
    throw new JoinRefused("An invite is open on this computer: this device is added once it is used or expires.");
  }
  const request = crypto.randomUUID();
  ownRequests.add(request);
  const answered = calls.until(
    [MESH_OFFER_DOC],
    async () => offerFor((await calls.get(MESH_OFFER_DOC)).value, request),
    OFFER_ANSWER_MS,
    "This computer's host did not open an invite for this device. Update doriface-host.",
  );
  answered.catch(() => undefined);
  const offerCalls = {
    get: () => calls.get(MESH_OFFER_DOC),
    set: (value: { request: string; client?: true; own?: true }, version: number) =>
      calls.set(MESH_OFFER_DOC, value, version),
  };
  await askOnce(offerCalls, { request, client: true, own: true }, () => false);
  const answer = await answered;
  if (answer.phase === "failed") throw new JoinRefused(answer.reason);
  if (answer.phase !== "ready") throw new AdmissionEnded("The invite ended before this device used it.");
  const parsed = parsePairingFragment(answer.link.slice(answer.link.indexOf("#")));
  if (!parsed.ok) throw new JoinRefused(parsed.reason);
  return parsed.offer;
}

const pendingIn = (status: JsonValue, solo: JsonValue): readonly MeshPendingJoin[] =>
  parseMeshStatus(status)?.pending ?? parseSoloJoins(solo)?.pending ?? [];

/** What the host wrote back about this device's join in the approval document; undefined when it names another. */
const outcomeFor = (value: JsonValue, nonce: string): HostOutcome | undefined => {
  const answered = answeredIn(value);
  return answered?.nonce === nonce && answered.verdict === "approve" ? answered.outcome : undefined;
};

function ended(outcome: HostOutcome): AdmissionEnded {
  if (outcome.kind === "refused") return new AdmissionEnded(outcome.reason);
  return new AdmissionEnded(
    outcome.kind === "taken"
      ? "This device's join was already approved, and did not finish."
      : "This device's join ended before this computer approved it.",
  );
}

/**
 * Approves this device's own pending join on its own host, and nothing else: the one join whose id, card id, device key
 * and code are this device's own (`isOwn`). That is the comparison a person makes on two screens, made here because both
 * ends are this computer and the invite came over its token-authenticated loopback socket, not a link someone could have
 * swapped. Another device's join, the same code included, is never answered. An answer the host already took, refused or
 * found gone ends the admission (`AdmissionEnded`) instead of being written again.
 */
async function approveOwnJoin(calls: DocCalls, own: OwnJoin): Promise<boolean> {
  const join = await calls.until(
    [MESH_STATUS_DOC, SOLO_JOINS_DOC],
    async () => {
      const [status, solo] = await Promise.all([calls.get(MESH_STATUS_DOC), calls.get(SOLO_JOINS_DOC)]);
      return pendingIn(status.value, solo.value).find((held) => isOwn(held, own));
    },
    APPROVE_MS,
    "This computer's host did not show this device's join.",
  );
  return approveMatchedJoin(calls, join.nonce, own.code);
}

/** Read the approval version only after the pending join matches this device. */
async function approveMatchedJoin(calls: DocCalls, nonce: string, code: string): Promise<boolean> {
  const approval = await calls.get(MESH_APPROVAL_DOC);
  const before = outcomeFor(approval.value, nonce);
  if (before !== undefined && before.kind !== "sent") throw ended(before);
  if (before === undefined) await calls.set(MESH_APPROVAL_DOC, { approve: nonce, code }, approval.version);
  const outcome = await calls.until(
    [MESH_APPROVAL_DOC],
    async () => {
      const after = outcomeFor((await calls.get(MESH_APPROVAL_DOC)).value, nonce);
      return after === undefined || after.kind === "sent" ? undefined : after;
    },
    APPROVE_MS,
    "This computer's host did not answer this device's approval.",
  );
  if (outcome.kind !== "taken") throw ended(outcome);
  return true;
}

/** A refusal of the host's that asking again cannot change: the join was decided on the host, or its invite expired. */
const DECIDED = /^(the join was (denied|expired) on the inviting member|Ask for a new invite)$/;

/** The browser's own join on an invite, as the join page runs it, minus the page: the code is answered by `confirm`. */
const joinWithInvite: JoinWith = async (offer, context, confirm) => {
  const secure = await openBrowserJoin(offer, context.identity, context.name);
  try {
    await joinOnLink(
      secure,
      { hostId: offer.hostId, hostKey: offer.noiseStaticPub, relayUrl: offer.relayUrl },
      {
        invite: meshInviteOf({ kind: "link", mesh: true }),
        sign: context.identity.card,
        device: context.identity.device,
        membership: context.bundle,
        name: context.name,
        handshakeHash: secure.handshakeHash,
        // The join saved its anchor, with the offer its card answered, before the code is asked for.
        confirm: async (code) => {
          const anchor = await loadJoinAnchor();
          if (anchor === undefined) throw new JoinRefused("This device's join lost its invite.");
          return confirm(code, anchor.offer.nonce);
        },
      },
    );
  } catch (error) {
    // The next attempt opens a new invite; a saved anchor would only make the join page resume a spent one.
    await deviceStore.put(JOIN_ANCHOR_KEY, null);
    throw error;
  } finally {
    secure.close();
  }
};

/**
 * The roster conversation of the desktop app with its own computer's host, over the loopback socket. That socket carries
 * the host's per-launch token, which only the app that started the host holds: the owner of this computer, as an
 * owner-paired device is (design 5.3). A device with no mesh is taken into this computer's mesh on a client invite its
 * host opens for it and that it approves itself; a member refreshes from this computer's machine as from any other.
 */
export function thisComputerTalk(
  deps: ThisComputerDeps,
): (member: MemberTarget, context: RosterContext) => Promise<void> {
  const { calls, refresh, adopt, join = joinWithInvite, now = Date.now } = deps;
  return async (member, context) => {
    if (context.bundle.snapshot().phase === "empty") {
      await hostOnRelay(calls);
      const offer = await ownInvite(calls, now);
      const { card, device } = context.identity;
      noteOwnJoin({
        hostId: memberIdentityOf(card, device.publicKey).hostId,
        fingerprint: fingerprintOf(device.publicKey),
      });
      try {
        await join(offer, context, (code, nonce) => approveOwnJoin(calls, ownJoinOf(context, code, nonce)));
      } catch (error) {
        const final = error instanceof JoinRefused && !(error instanceof AdmissionEnded) && DECIDED.test(error.message);
        throw final ? new AdmissionEnded(error.message, { cause: error }) : error;
      }
      return adopt(offer.hostId);
    }
    // A loopback selection saved before its host was known names none: this computer's host says which it is.
    const self = member.hostId !== "" ? member.hostId : parseMeshStatus((await calls.get(MESH_STATUS_DOC)).value)?.self;
    const machine = context.bundle.snapshot().machines.find((held) => held.hostId === self);
    if (self === undefined || machine === undefined) {
      throw new JoinRefused("This computer's host is not a machine of this device's mesh.");
    }
    adopt(self);
    await refresh(machine, context);
  };
}
