import type { HcConnection } from "@doriface/client";
import {
  ATTACHED_DOC,
  isJsonObject,
  type JsonValue,
  MESH_STATUS_DOC,
  type MeshStatus,
  PAIRED_DEVICES_DOC,
  type PairedDevicesDoc,
  RELAY_USAGE_DOC,
  type RelayUsageDoc,
  SOLO_JOINS_DOC,
  type SoloJoins,
  isConflict,
} from "@doriface/protocol";

import type { UsageWrites } from "./usage-due.ts";

/**
 * herdr's documents: `doc.get` (with `on`, a connected machine's document, read through its line) and a `doc.set` that
 * refuses with `conflict` when the version moved.
 */
export interface DocStore {
  get(name: string, on?: string): Promise<{ readonly value: JsonValue; readonly version: number }>;
  set(name: string, value: JsonValue, version: number): Promise<{ readonly version: number }>;
}

export const docStoreOf = (connection: Pick<HcConnection, "call">): DocStore => ({
  get: (name, on) => connection.call("doc.get", on === undefined ? { name } : { name, on }),
  set: (name, value, version) => connection.call("doc.set", { name, value, version }),
});

/** A writer between our read and our write; three in a row means something rewrites the document in a loop. */
const ATTEMPTS = 3;

/** What a publish did: wrote the status, cleared this host's own stale document, or found the document already right. */
export type MeshStatusPublish = "written" | "cleared" | "unchanged";

/**
 * Writes this host's status to the `doriface-mesh` document unless it already holds exactly that. A host in no mesh
 * clears only a document that names it as `self`: any host and any fixture on the same core can write this document, and
 * deleting one that belongs to somebody else would take the mesh another host is publishing away from every reader. Any
 * client can write the document, so a `conflict` means it moved since the read, possibly by a newer publish of this
 * host's own. Each attempt therefore reads the document and asks `current` for the status as it is now: a retry never
 * writes the snapshot an earlier attempt started with over a newer one.
 */
export function publishMeshStatus(
  store: DocStore,
  current: () => MeshStatus | undefined,
  self: string,
): Promise<MeshStatusPublish> {
  return attemptPublish(store, MESH_STATUS_DOC, current, self, 1);
}

/** Writes the joins waiting on a host in no mesh to `doriface-joins` by the same rules (#2939), clearing only its own. */
export function publishSoloJoins(
  store: DocStore,
  current: () => SoloJoins | undefined,
  self: string,
): Promise<MeshStatusPublish> {
  return attemptPublish(store, SOLO_JOINS_DOC, current, self, 1);
}

/**
 * Writes what this host passed through its relay to `doriface-relay-usage`, in a mesh or not, by the same rules (#3489),
 * when {@link UsageWrites} says it is due: a held summary reports `unchanged`, and the document keeps what it said.
 */
export async function publishRelayUsage(
  store: DocStore,
  current: () => RelayUsageDoc | undefined,
  self: string,
  writes: UsageWrites,
): Promise<MeshStatusPublish> {
  const doc = current();
  if (doc !== undefined && !writes.due(doc)) return "unchanged";
  const result = await attemptPublish(store, RELAY_USAGE_DOC, current, self, 1);
  if (doc !== undefined) writes.wrote(doc, result !== "unchanged");
  return result;
}

/** Writes the devices paired to this host to `doriface-devices` (#2002), in a mesh or not, by the same rules. */
export function publishPairedDevices(
  store: DocStore,
  current: () => PairedDevicesDoc | undefined,
  self: string,
): Promise<MeshStatusPublish> {
  return attemptPublish(store, PAIRED_DEVICES_DOC, current, self, 1);
}

/** Writes the machines attached to this host's core that it shares with the mesh (#2997), by the same rules. */
export function publishAttached(
  store: DocStore,
  current: () => JsonValue | undefined,
  self: string,
): Promise<MeshStatusPublish> {
  return attemptPublish(store, ATTACHED_DOC, current, self, 1);
}

/**
 * This host's own document left over from a mesh it has left: its `self` field is us, and we are in no mesh. Only that
 * field is read, not the whole document: a document this host wrote in a shape the current parser refuses (an older
 * version, or one no longer consistent) is still ours to clear (#809).
 */
const ours = (value: JsonValue, self: string): boolean => isJsonObject(value) && value["self"] === self;

async function attemptPublish(
  store: DocStore,
  name: string,
  current: () => JsonValue | undefined,
  self: string,
  attempt: number,
): Promise<MeshStatusPublish> {
  const doc = await store.get(name);
  const status = current();
  if (status === undefined && !ours(doc.value, self)) return "unchanged";
  if (status !== undefined && isJsonObject(doc.value) && Bun.deepEquals(doc.value, status)) return "unchanged";
  try {
    await store.set(name, status ?? null, doc.version);
    return status === undefined ? "cleared" : "written";
  } catch (error) {
    if (!isConflict(error) || attempt >= ATTEMPTS) throw error;
    return attemptPublish(store, name, current, self, attempt + 1);
  }
}

/**
 * Changes a document another host writes, only where `patch` answers something else than it holds. A document that is
 * not an object (none yet, or cleared) is left to its writer.
 */
export async function patchDoc(
  store: DocStore,
  name: string,
  patch: (value: Readonly<Record<string, JsonValue | undefined>>) => JsonValue,
  attempt: number = 1,
): Promise<void> {
  const doc = await store.get(name);
  if (!isJsonObject(doc.value)) return;
  const next = patch(doc.value);
  if (Bun.deepEquals(doc.value, next)) return;
  try {
    await store.set(name, next, doc.version);
  } catch (error) {
    if (!isConflict(error) || attempt >= ATTEMPTS) throw error;
    await patchDoc(store, name, patch, attempt + 1);
  }
}
