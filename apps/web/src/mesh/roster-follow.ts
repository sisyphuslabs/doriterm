import type { HcConnection } from "@doriface/client";
import { recordsHead } from "@doriface/mesh";
import { MESH_STATUS_DOC, type MeshStatus, parseMeshStatus } from "@doriface/protocol";
import { connectionStore } from "../connection/store.ts";
import { rosterFor } from "../roster/rosters.ts";
import { DEFAULT_SLOT } from "./identity-slots.ts";
import { membershipBundle } from "./membership-state.ts";
import type { MembershipStore } from "./membership.ts";
import { refreshFrom } from "./roster-refresh.ts";

type Entry = ReturnType<typeof connectionStore.entries>[number];

export interface FollowDeps {
  readonly entries: () => readonly Entry[];
  readonly subscribe: (listener: () => void) => () => void;
  /** The session the workspace shows, whose roster is open already; undefined when none is. */
  readonly shown: () => HcConnection | undefined;
  /** Calls `heard` when the session's own mesh status changes and after a gap in its feed. */
  readonly onStatus: (connection: HcConnection, heard: () => void) => () => void;
  readonly status: (
    connection: HcConnection,
  ) => Promise<(Pick<MeshStatus, "meshId" | "records"> & { readonly members?: MeshStatus["members"] }) | undefined>;
  readonly bundle: (slot: string) => MembershipStore | undefined;
  readonly refresh: (entry: Entry) => Promise<void>;
  /** Called on the offline -> online edge when a peer's mesh status reports another member present/connected. */
  readonly peerOnline?: ((hostId: string) => void) | undefined;
}

/**
 * One session's comparison of the machine's record set with the one this browser holds for that machine's mesh. When the
 * heads differ the roster is asked, once per head the machine publishes: a machine that is behind this browser is not
 * asked again until its records change, which keeps a refresh (the whole record set) bounded as design 12 requires.
 */
function sessionCheck(entry: Entry, connection: HcConnection, deps: FollowDeps): () => Promise<void> {
  const slot = entry.target.keySlot ?? DEFAULT_SLOT;
  const asked = new Set<string>();
  const seenOnline = new Set<string>();
  let running: Promise<void> | undefined;
  let again = false;
  const compare = async (): Promise<void> => {
    const view = deps.bundle(slot)?.snapshot();
    if (view?.phase !== "joined") return;
    const status = await deps.status(connection);
    if (status === undefined || status.meshId !== view.mesh) return;
    if (status.members !== undefined && deps.peerOnline !== undefined) {
      for (const member of status.members) {
        if (member.hostId === entry.target.hostId) continue;
        if (member.presence || member.line === "connected") {
          if (!seenOnline.has(member.hostId)) {
            seenOnline.add(member.hostId);
            deps.peerOnline(member.hostId);
          }
        } else {
          seenOnline.delete(member.hostId);
        }
      }
    }
    const head = status.records;
    if (head === undefined) return;
    if (head.digest === recordsHead(view.records).digest || asked.has(head.digest)) return;
    asked.add(head.digest);
    await deps.refresh(entry);
  };
  const run = async (): Promise<void> => {
    again = false;
    // A refused or failed refresh is the machine's answer for this head; the next head it publishes is asked again.
    await compare().catch(() => undefined);
    if (again) return run();
    running = undefined;
  };
  return () => {
    if (running !== undefined) {
      again = true;
      return running;
    }
    running = run();
    return running;
  };
}

/**
 * Keeps every held mesh's records level with its machines (#3271): each session is compared when it opens, so a browser
 * that was away during a change catches up on its reconnect, and the shown session is compared again on every change to
 * its machine's mesh status and after every gap in its feed, so a change reaches this browser within that machine's
 * publish. Only the shown session is followed live: its roster is open already, and the machines' record sets converge.
 */
export function followMeshHeads(deps: FollowDeps = BROWSER): () => void {
  const checks = new Map<HcConnection, () => Promise<void>>();
  let watched: { readonly connection: HcConnection; readonly stop: () => void } | undefined;
  const read = (): void => {
    const open = new Set<HcConnection>();
    for (const entry of deps.entries()) {
      const { state } = entry;
      if (state.phase !== "open" || state.path === "loopback") continue;
      open.add(state.connection);
      if (checks.has(state.connection)) continue;
      const check = sessionCheck(entry, state.connection, deps);
      checks.set(state.connection, check);
      void check();
    }
    for (const session of checks.keys()) if (!open.has(session)) checks.delete(session);
    const shown = deps.shown();
    const check = shown === undefined ? undefined : checks.get(shown);
    if (watched?.connection === shown && check !== undefined) return;
    watched?.stop();
    watched =
      shown === undefined || check === undefined
        ? undefined
        : { connection: shown, stop: deps.onStatus(shown, () => void check()) };
  };
  const off = deps.subscribe(read);
  read();
  return () => {
    off();
    watched?.stop();
    checks.clear();
  };
}

/** A session's mesh status as the core serves it: its `doriface-mesh` document, and that document's change events. */
export const HC_STATUS: Pick<FollowDeps, "onStatus" | "status"> = {
  onStatus: (connection, heard) => {
    const roster = rosterFor(connection);
    const stops = [
      // The roster's feed, which carries the doc events, runs only while someone holds it: a workspace view does, Settings
      // and a page with no view do not, so the follower holds it itself (#3271).
      roster.subscribe(() => undefined),
      roster.onGap(heard),
      roster.onDoc((machine, name) => (machine === null && name === MESH_STATUS_DOC ? heard() : undefined)),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  },
  status: async (connection) => parseMeshStatus((await connection.call("doc.get", { name: MESH_STATUS_DOC })).value),
};

const BROWSER: FollowDeps = {
  ...HC_STATUS,
  entries: () => connectionStore.entries(),
  subscribe: (listener) => connectionStore.subscribe(listener),
  shown: () => (connectionStore.state.phase === "open" ? connectionStore.state.connection : undefined),
  bundle: membershipBundle,
  refresh: (entry) => refreshFrom(entry, (bundle) => bundle.snapshot().phase === "joined"),
  peerOnline: (hostId) => connectionStore.signalPresence(hostId),
};
