import type { HcConnection } from "@doriface/client";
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
import { JOIN_ANCHOR_KEY } from "../pair/join-anchor.ts";
import { deviceStore } from "../storage/idb.ts";
import { askOnce, OFFER_ANSWER_MS, offerFor } from "../workspace/join-command.ts";
import { openBrowserJoin } from "./join.ts";
import { joinOnLink } from "./joiner.ts";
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

/** Joins with `offer` as `context`'s identity into `context.bundle`; `confirm` answers the join code. */
export type JoinWith = (
  offer: PairingOffer,
  context: RosterContext,
  confirm: (code: string) => Promise<boolean>,
) => Promise<void>;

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
    set: (value: { request: string; client?: true }, version: number) => calls.set(MESH_OFFER_DOC, value, version),
  };
  await askOnce(offerCalls, { request, client: true }, () => false);
  const answer = await answered;
  if (answer.phase === "failed") throw new JoinRefused(answer.reason);
  if (answer.phase !== "ready") throw new JoinRefused("The invite ended before this device used it.");
  const parsed = parsePairingFragment(answer.link.slice(answer.link.indexOf("#")));
  if (!parsed.ok) throw new JoinRefused(parsed.reason);
  return parsed.offer;
}

const pendingIn = (status: JsonValue, solo: JsonValue): readonly MeshPendingJoin[] =>
  parseMeshStatus(status)?.pending ?? parseSoloJoins(solo)?.pending ?? [];

/**
 * Approves this device's own pending join on its own host: the comparison a person makes on two screens, made here
 * because both ends are this computer and the invite came over its token-authenticated loopback socket, not a link
 * someone could have swapped.
 */
async function approveOwnJoin(calls: DocCalls, code: string): Promise<boolean> {
  const join = await calls.until(
    [MESH_STATUS_DOC, SOLO_JOINS_DOC],
    async () => {
      const [status, solo] = await Promise.all([calls.get(MESH_STATUS_DOC), calls.get(SOLO_JOINS_DOC)]);
      return pendingIn(status.value, solo.value).find((held) => held.kind === "client" && held.code === code);
    },
    APPROVE_MS,
    "This computer's host did not show this device's join.",
  );
  const { version } = await calls.get(MESH_APPROVAL_DOC);
  await calls.set(MESH_APPROVAL_DOC, { approve: join.nonce, code }, version);
  return true;
}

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
        confirm,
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
      const offer = await ownInvite(calls, now);
      await join(offer, context, (code) => approveOwnJoin(calls, code));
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
