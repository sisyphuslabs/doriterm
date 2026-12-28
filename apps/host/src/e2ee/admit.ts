import type { PairingRefusal } from "@doriface/client";
import { agentPairingCode, base64urlEncode, CloseCode, fingerprintOf, hostIdOf } from "@doriface/crypto";
import { OPEN_POLICY, type PlanPolicy, requireWithin } from "@doriface/policy";
import type { AuthorizeIndex } from "../mesh/authorize-index.ts";
import type { JoinDecision, PendingJoin, PendingJoins } from "../mesh/pending-joins.ts";
import type { DeviceStore } from "../state/devices.ts";
import type { UnaskedPass } from "../state/first-device.ts";
import type { PairingClaim } from "../state/pairing.ts";

export type Admission = { readonly ok: true } | { readonly ok: false; readonly code: number; readonly reason: string };

/** What the approval gate needs of the host's pending joins: it asks and expires, and never decides. */
export type PairingApprovals = Pick<PendingJoins, "ask" | "expire" | "outdated">;

/** A mesh member's key pairs no device, whoever would let it in, so nobody is asked about it. */
export function keyRefusal(mesh: AuthorizeIndex | undefined, clientStatic: Uint8Array): Admission | undefined {
  return mesh?.claimsKey(base64urlEncode(clientStatic)) === true
    ? { ok: false, code: CloseCode.UnknownDevice, reason: "this key belongs to a mesh member" }
    : undefined;
}

/** Stores a device whose pairing completed, unless its key is a mesh member's or the plan has no room for it. */
function storeDevice(
  devices: DeviceStore,
  clientStatic: Uint8Array,
  mesh: AuthorizeIndex | undefined,
  policy: PlanPolicy,
  add: () => unknown,
): Admission {
  const refused = keyRefusal(mesh, clientStatic);
  if (refused !== undefined) return refused;
  try {
    const paired = devices.list();
    if (!paired.some((device) => device.clientStaticPub === base64urlEncode(clientStatic))) {
      const room = requireWithin(policy, "devices", paired.length);
      if (!room.allowed) return { ok: false, code: CloseCode.UnknownDevice, reason: room.message };
    }
    add();
  } catch (error) {
    return { ok: false, code: 1011, reason: `cannot store the paired device: ${String(error)}` };
  }
  return { ok: true };
}

const USED = { ok: false, code: CloseCode.UnknownDevice, reason: "the pairing offer was already used" } as const;

/**
 * Finishes a confirmed pairing nobody is asked about, which `decide` lets in as it is stored; undefined when that is no
 * longer so, and the owner must be asked. It burns the offer first, then stores the device. A second handshake that confirmed with
 * an already used offer is refused, and a store failure leaves the offer burned rather than reusable.
 */
export function admitPairing(
  claim: PairingClaim,
  devices: DeviceStore,
  clientStatic: Uint8Array,
  name: string,
  decide: () => UnaskedPass | undefined,
  mesh?: AuthorizeIndex | undefined,
  policy: PlanPolicy = OPEN_POLICY,
): Admission | undefined {
  if (!claim.complete()) return USED;
  let stored = true;
  const admission = storeDevice(devices, clientStatic, mesh, policy, () => {
    stored = devices.addUnasked(clientStatic, name, decide, claim.mcp) !== undefined;
  });
  return stored ? admission : undefined;
}

/** What the pairing session ends with when an owner did not approve the device in time. */
export const APPROVAL_REFUSALS: Readonly<Record<Exclude<JoinDecision, "approved">, string>> = {
  denied: "the owner denied this device",
  expired: "no owner approved this device before the offer ended",
};

export const OUTDATED = "update the app on this device, then connect again with the same link or code";

export interface AskedPairing {
  readonly claim: PairingClaim;
  /** This very handshake has burned the offer already. */
  readonly spent?: boolean | undefined;
  readonly approvals: PairingApprovals | undefined;
  /** How the device came: the relay, or this host's network listener. */
  readonly via: "relay" | "lan";
  /** The device shows the digits and waits. */
  readonly waits: boolean;
  /** Tells a device that waits that the owner is being asked, and for how long at most. */
  readonly waiting: (waitMs: number) => void;
  /** Tells a device whose app cannot wait to update it. */
  readonly outdated: () => void;
  /** Tells a device that waits why nothing was connected. */
  readonly refused: (reason: PairingRefusal) => void;
  readonly handshakeHash: Uint8Array;
  readonly clientStatic: Uint8Array;
  readonly name: string;
  /** Settles when the agent's session closes before an owner answered, which ends its request. */
  readonly closed: Promise<void>;
}

/**
 * A pairing whose owner is asked (an agent's since #2939, and every offer that states no reason not to): the offer is
 * burned as soon as the handshake confirms, so it pairs one device, the one that waits. The
 * request then waits for the owner until the offer's own expiry, and only an approval stores the device. A denial, an
 * expiry or the device hanging up leaves none. A device whose app cannot wait is sent away with the offer unspent.
 */
export async function approveDevice(
  pairing: AskedPairing,
  devices: DeviceStore,
  mesh: AuthorizeIndex | undefined,
  policy: PlanPolicy = OPEN_POLICY,
): Promise<Admission> {
  const { claim, approvals, clientStatic, name, via, waits } = pairing;
  // An agent's link tells its command to wait, so an agent needs not say that it does.
  if (!claim.agent && !waits) {
    approvals?.outdated(name);
    pairing.outdated();
    return { ok: false, code: CloseCode.UnknownDevice, reason: OUTDATED };
  }
  if (pairing.spent !== true && !claim.complete()) {
    if (waits) pairing.refused("used");
    return USED;
  }
  if (approvals === undefined) {
    return { ok: false, code: CloseCode.UnknownDevice, reason: "this host cannot ask an owner to approve a device" };
  }
  if (waits) pairing.waiting(claim.expiresAt - Date.now());
  const noisePub = base64urlEncode(clientStatic);
  const join: PendingJoin = {
    nonce: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    name,
    hostId: hostIdOf(clientStatic),
    fingerprint: fingerprintOf(clientStatic),
    noisePub,
    kind: claim.agent ? "agent" : "device",
    via,
    expiresAt: claim.expiresAt,
    code: agentPairingCode(pairing.handshakeHash),
    // The device has nothing left to confirm: an owner's approval settles the request at once.
    joinerConfirmed: true,
    mcp: claim.mcp,
    invite: claim.invite,
  };
  void pairing.closed.then(() => approvals.expire(join.nonce));
  const decision = await approvals.ask(join);
  if (decision !== "approved") {
    if (waits) pairing.refused(decision);
    return { ok: false, code: CloseCode.UnknownDevice, reason: APPROVAL_REFUSALS[decision] };
  }
  return storeDevice(devices, clientStatic, mesh, policy, () => devices.add(clientStatic, name, new Date(), claim.mcp));
}
