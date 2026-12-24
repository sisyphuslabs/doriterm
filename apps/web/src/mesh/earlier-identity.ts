import { base64urlEncode, CloseCode, closeCodeOf } from "@doriface/crypto";
import { useSyncExternalStore } from "react";
import type { ConnectionSettings, MemberTarget } from "../connection/settings.ts";
import type { connectionStore } from "../connection/store.ts";
import { deviceStore, type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { vaultOf } from "../storage/key-vault.ts";
import { DELETED_KEY, readStoredKey } from "../storage/stored-key.ts";
import { VAULT_KEY } from "../vault/app-vault-key.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { pageKeys, slotKeys } from "./identity-slots.ts";
import { MembershipStore } from "./membership.ts";
import { merge } from "./bundle-merge.ts";
import { currentRecord } from "./mesh-record.ts";
import { DEFAULT_SLOT, type HeldMembership, withMeshLock, writeRecord } from "./membership-list.ts";
import type { RosterDeps } from "./roster-refresh.ts";

/**
 * An identity this phone had before its app kept keys behind the phone's lock (#707). Such a key is never moved there, so
 * the phone pairs again. Until then the old identity waits here for one last act: once the new pairing is in, it leaves
 * with its own keys. After that, only the new keys are kept.
 */
interface EarlierIdentity {
  /** The member's own key in its mesh, or the paired host. */
  readonly id: string;
  readonly from:
    | { readonly membership: HeldMembership }
    | { readonly host: MemberTarget; readonly relayUrl: ConnectionSettings["relayUrl"] };
  readonly device: unknown;
  readonly sign: unknown;
}

const KEY = "mesh.earlier-identities";

const isEarlier = (value: unknown): value is EarlierIdentity =>
  typeof value === "object" && value !== null && ["id", "from", "device"].every((key) => key in value);

async function earlierIdentities(storage: KeyValueStore): Promise<readonly EarlierIdentity[]> {
  const stored = await storage.get(KEY);
  return Array.isArray(stored) ? stored.filter(isEarlier) : [];
}

let waiting = false;
const listeners = new Set<() => void>();
const isWaiting = (): boolean => waiting;
function show(next: boolean): void {
  waiting = next;
  for (const listener of listeners) listener();
}

/** Whether this phone was paired before its keys moved behind the lock, and has not been paired again yet. */
export function usePairsAgain(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isWaiting,
    isWaiting,
  );
}

const PAGE_KEYS = ["device-key", "mesh-sign-key", "device-key.probe", "mesh-sign-key.probe", VAULT_KEY];

export type PairedHosts = Pick<ConnectionSettings, "mode" | "members" | "relayUrl">;

/**
 * Before a membership without keys in the app's store is retired: the old identity waits, for its mesh and for each host
 * in `paired`, which `forget` then drops from the app.
 */
export async function setEarlierAside(
  lost: readonly HeldMembership[],
  paired: PairedHosts,
  forget: () => void,
  storage = deviceStore,
): Promise<void> {
  if (vaultOf(storage) === undefined) return;
  await withMeshLock(async () => {
    const kept = [...(await earlierIdentities(storage))];
    const add = (id: string, from: EarlierIdentity["from"], [device, sign]: readonly unknown[]): void => {
      if (device != null && !kept.some((each) => each.id === id)) kept.push({ id, from, device, sign });
    };
    const keysOf = (slot: string) =>
      Promise.all([
        readStoredKey(pageKeys(storage, slot), "device-key"),
        readStoredKey(pageKeys(storage, slot), "mesh-sign-key"),
      ]);
    const held = await Promise.all(lost.map((membership) => keysOf(membership.keySlot)));
    lost.forEach((membership, index) => add(membership.signPub, { membership }, held[index] ?? []));
    const own = await keysOf(DEFAULT_SLOT);
    const hosts = paired.mode === "relay" ? paired.members.filter((host) => host.hostKey !== "") : [];
    for (const host of hosts) add(host.hostId, { host, relayUrl: paired.relayUrl }, own);
    if (kept.length > 0) await storage.put(KEY, kept);
    if (own[0] != null && hosts.length > 0) forget();
    await Promise.all(PAGE_KEYS.map((key) => storage.put(key, DELETED_KEY)));
    show(kept.length > 0);
  });
}

/** The old identity, in a store of its own: the phone's slots, and the app's key store behind them, never see its keys. */
async function earlierSelf({ device, sign }: EarlierIdentity, held?: HeldMembership) {
  const store = memoryStore();
  await store.put("device-key", device);
  if (sign != null) await store.put("mesh-sign-key", sign);
  if (held !== undefined)
    await writeRecord(store, {
      memberships: [{ ...held, keySlot: DEFAULT_SLOT }],
      slots: [],
      next: held.generation + 1,
    });
  const identity = await loadBrowserIdentity(slotKeys(store, DEFAULT_SLOT));
  const bundle = new MembershipStore(store, {
    signPub: base64urlEncode(identity.card.publicKey),
    devicePub: base64urlEncode(identity.device.publicKey),
  });
  await bundle.load();
  return { identity, bundle };
}

/** Takes the old identity off a host it was paired with; done too when the host no longer knows it. */
async function leaveHost(
  each: EarlierIdentity,
  host: MemberTarget,
  relayUrl: string,
  talk: RosterDeps["talk"],
): Promise<boolean> {
  const self = await earlierSelf(each);
  return talk(host, { ...self, source: host, name: "phone", relayUrl, action: "leave" }).then(
    () => true,
    (error: unknown) => error instanceof Error && closeCodeOf(error) === CloseCode.UnknownDevice,
  );
}

/** Leaves the mesh as the old identity, through the first of its machines that answers. */
async function leaveMesh(
  each: EarlierIdentity,
  membership: HeldMembership,
  current: readonly HeldMembership[],
  talk: RosterDeps["talk"],
): Promise<boolean> {
  // What the new pairing learned of the same mesh counts too: an entry already removed there needs no leaving, and the
  // machines it would ask refuse its key.
  const learned = current.find((other) => other.meshId === membership.meshId)?.records ?? [];
  const { identity, bundle } = await earlierSelf(each, {
    ...membership,
    records: merge(membership.records, learned),
  });
  const { machines, self } = bundle.snapshot();
  for (const machine of machines) {
    const context = { identity, bundle, source: machine, name: self?.name ?? "", relayUrl: membership.relayUrl };
    // oxlint-disable-next-line no-await-in-loop -- the next machine is asked only when this one did not answer
    await talk(machine, { ...context, action: "leave" }).catch(() => undefined);
    if (bundle.snapshot().phase === "removed") return true;
  }
  return bundle.snapshot().phase !== "joined";
}

/** Every old identity leaves where it was; one that reaches no machine waits for the next connection. */
export async function leaveAsEarlier(talk: RosterDeps["talk"], storage: KeyValueStore = deviceStore): Promise<void> {
  const { memberships } = await currentRecord(storage);
  for (const each of await earlierIdentities(storage)) {
    // oxlint-disable-next-line no-await-in-loop -- one conversation at a time
    const left = await ("host" in each.from
      ? leaveHost(each, each.from.host, each.from.relayUrl, talk)
      : leaveMesh(each, each.from.membership, memberships, talk));
    if (!left) continue;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await withMeshLock(async () => {
      const rest = (await earlierIdentities(storage)).filter((other) => other.id !== each.id);
      await storage.put(KEY, rest.length === 0 ? undefined : rest);
      show(rest.length > 0);
    });
  }
}

/** An open session means the new pairing is in, since the old keys open none: each one gives the old identities a try. */
export function leaveOncePairedAgain(
  sessions: Pick<typeof connectionStore, "entries" | "subscribe">,
  talk: RosterDeps["talk"],
): void {
  const tried = new WeakSet<object>();
  let last: Promise<void> = Promise.resolve();
  const read = (): void => {
    for (const { state } of sessions.entries()) {
      if (state.phase !== "open" || tried.has(state.connection)) continue;
      tried.add(state.connection);
      last = last
        .then(() => leaveAsEarlier(talk))
        .catch((error: unknown) => console.error(`leave as before: ${error}`));
    }
  };
  sessions.subscribe(read);
  read();
}
