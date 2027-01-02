import type { Signed, View } from "@doriface/mesh";
import type { Clock } from "./clock.ts";
import type { Readiness } from "./format-readiness.ts";
import type { Gossip } from "./gossip.ts";
import type { MeshView } from "./mesh-view.ts";
import type { Reconciler } from "./reconciler.ts";
import type { MeshHooks } from "./host-hooks.ts";
import type { SyncFacts } from "./live-facts.ts";
import type { PendingJoinFact } from "./status-sources.ts";

/** The part of `HostSync` the mesh commands drive: its gossip and runtime once sync runs, starting it, ending it. */
export interface SyncHandle {
  readonly gossip: Gossip | undefined;
  readonly runtime:
    | {
        readonly gossip: Pick<Gossip, "stop">;
        readonly reconciler: Pick<Reconciler, "reconcile" | "remaining" | "refreshLines">;
      }
    | undefined;
  changed(): void;
  /** Ends the running mesh after a leave; a later join starts the next one. */
  leave(): void | Promise<void>;
  /** Whether every machine member reads the format a client admission needs; see `MeshHooks.formatReady`. */
  formatReady(records?: readonly Signed[], view?: View): Readiness;
  /** The running mesh's live facts. */
  live(): SyncFacts;
}

/** The view with no member: a reconcile against it removes every mesh machine from this host's core. */
const NO_MEMBERS: MeshView = { members: [], revoked: [] };

/** How often a confirmation wait looks again: confirmations arrive as the peers' next `hello`. */
const CONFIRM_STEP_MS = 250;

/** Takes every mesh machine of the mesh `runtime` ran out of this host's core. */
async function remove({ gossip, reconciler }: NonNullable<SyncHandle["runtime"]>): Promise<void> {
  gossip.stop();
  // The reconciler logs a failed run and resolves, so what is still in the core is read back.
  await reconciler.reconcile(NO_MEMBERS);
  const kept = await reconciler.remaining();
  if (kept.length > 0) throw new Error(`${kept.map((name) => JSON.stringify(name)).join(", ")} still in herdr`);
}

/**
 * The mesh commands' hooks on this host's sync (design 5.3 and 6.5). A record the store signed is pushed with
 * `gossip.stored`, which sends it on open sessions and dials every member still owed it. A member confirms a
 * record once its `hello` names heads that cover it. What else it lacks does not count: of several members that take a
 * leave, each one's ack reaches this host before the others can have it.
 */
export function syncHooks(sync: SyncHandle, clock: Clock, pending: () => readonly PendingJoinFact[]): MeshHooks {
  /** The removal each runtime's leave runs: one that comes during it, for a mesh that never started, shares it. */
  const leaves = new WeakMap<object, Promise<void>>();
  const wait = (ms: number): Promise<void> => new Promise((resolve) => void clock.after(ms, resolve));
  return {
    push(records) {
      const running = sync.gossip;
      if (running !== undefined) return running.stored(records);
      sync.changed();
      sync.gossip?.stored(records);
    },
    async confirmations(record, withinMs) {
      const gossip = sync.gossip;
      if (gossip === undefined) return [];
      // Browsers and phones that leave with this machine are owed the leave too, but have no sync to confirm it on.
      const machines = gossip.owed().flatMap((member) => (member.kind === "client" ? [] : [member.signPub]));
      const confirmed = (): readonly string[] => machines.filter((key) => gossip.holds(key, record));
      const deadline = clock.now() + withinMs;
      const untilConfirmed = async (): Promise<readonly string[]> => {
        const now = confirmed();
        if (now.length === machines.length || clock.now() >= deadline) return now;
        await wait(Math.min(CONFIRM_STEP_MS, deadline - clock.now()));
        return untilConfirmed();
      };
      return untilConfirmed();
    },
    left() {
      const { runtime } = sync;
      if (runtime === undefined) return Promise.resolve(sync.leave());
      const leaving = leaves.get(runtime) ?? remove(runtime).finally(() => sync.leave());
      leaves.set(runtime, leaving);
      return leaving;
    },
    live: () => ({ ...sync.live(), pending: pending() }),
    refreshLines: () => sync.runtime?.reconciler.refreshLines() ?? Promise.resolve(),
    floor: () => sync.gossip?.floor(),
    formatReady: (records, view) => sync.formatReady(records, view),
  };
}
