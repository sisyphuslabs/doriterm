import { base64urlEncode } from "@doriface/crypto";
import { useSyncExternalStore } from "react";
import type { connectionStore } from "../connection/store.ts";
import { deviceStore, type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { vaultOf } from "../storage/key-vault.ts";
import { readStoredKey } from "../storage/stored-key.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { pageKeys, slotKeys } from "./identity-slots.ts";
import { MembershipStore } from "./membership.ts";
import { merge } from "./bundle-merge.ts";
import { currentRecord } from "./mesh-record.ts";
import { DEFAULT_SLOT, type HeldMembership, withMeshLock, writeRecord } from "./membership-list.ts";
import type { RosterDeps } from "./roster-refresh.ts";

/**
 * A mesh identity this phone had before its app kept keys behind the phone's lock (#707). Such a key is never moved
 * there, so the phone pairs again. Until then the old identity waits here for one last act: once the new pairing is in, it
 * leaves the mesh with its own keys, and both are deleted.
 */
interface EarlierIdentity {
  readonly membership: HeldMembership;
  readonly device: unknown;
  readonly sign: unknown;
}

const KEY = "mesh.earlier-identities";

const isEarlier = (value: unknown): value is EarlierIdentity =>
  typeof value === "object" && value !== null && ["membership", "device", "sign"].every((key) => key in value);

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

/** Before a membership without keys in the app's store is retired: its old keys, if the page's storage has them, wait. */
export async function setEarlierAside(lost: readonly HeldMembership[], storage = deviceStore): Promise<void> {
  if (vaultOf(storage) === undefined) return;
  await withMeshLock(async () => {
    const kept = [...(await earlierIdentities(storage))];
    for (const membership of lost) {
      if (kept.some((each) => each.membership.signPub === membership.signPub)) continue;
      const keys = pageKeys(storage, membership.keySlot);
      // oxlint-disable-next-line no-await-in-loop -- one identity after another, each written whole below
      const [device, sign] = await Promise.all([
        readStoredKey(keys, "device-key"),
        readStoredKey(keys, "mesh-sign-key"),
      ]);
      if (device != null && sign != null) kept.push({ membership, device, sign });
    }
    if (kept.length > 0) await storage.put(KEY, kept);
    show(kept.length > 0);
  });
}

/** Leaves the mesh as the old identity, through the first of its machines that answers. */
async function leave(
  { membership, device, sign }: EarlierIdentity,
  current: readonly HeldMembership[],
  talk: RosterDeps["talk"],
): Promise<boolean> {
  // A store of its own: the phone's slots, and the app's key store behind them, never see these keys.
  const store = memoryStore();
  await store.put("device-key", device);
  await store.put("mesh-sign-key", sign);
  // What the new pairing learned of the same mesh counts too: an entry already removed there needs no leaving, and the
  // machines it would ask refuse its key.
  const learned = current.find((each) => each.meshId === membership.meshId)?.records ?? [];
  const held = { ...membership, records: merge(membership.records, learned), keySlot: DEFAULT_SLOT };
  await writeRecord(store, { memberships: [held], slots: [], next: membership.generation + 1 });
  const identity = await loadBrowserIdentity(slotKeys(store, DEFAULT_SLOT));
  const [signPub, devicePub] = [identity.card, identity.device].map((key) => base64urlEncode(key.publicKey));
  const bundle = new MembershipStore(store, { signPub: signPub ?? "", devicePub: devicePub ?? "" });
  await bundle.load();
  const { machines, self } = bundle.snapshot();
  for (const machine of machines) {
    const context = { identity, bundle, source: machine, name: self?.name ?? "", relayUrl: membership.relayUrl };
    // oxlint-disable-next-line no-await-in-loop -- the next machine is asked only when this one did not answer
    await talk(machine, { ...context, action: "leave" }).catch(() => undefined);
    if (bundle.snapshot().phase === "removed") return true;
  }
  return bundle.snapshot().phase !== "joined";
}

/** Every old identity leaves its mesh; one that reaches no machine waits for the next connection. */
export async function leaveAsEarlier(talk: RosterDeps["talk"], storage: KeyValueStore = deviceStore): Promise<void> {
  const { memberships } = await currentRecord(storage);
  for (const each of await earlierIdentities(storage)) {
    // oxlint-disable-next-line no-await-in-loop -- one conversation at a time
    if (!(await leave(each, memberships, talk))) continue;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await withMeshLock(async () => {
      const left = (await earlierIdentities(storage)).filter(
        (other) => other.membership.signPub !== each.membership.signPub,
      );
      await storage.put(KEY, left.length === 0 ? undefined : left);
      show(left.length > 0);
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
