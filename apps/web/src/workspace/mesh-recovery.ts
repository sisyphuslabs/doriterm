import { messageOf } from "@doriface/protocol";
import type { MeshUplink } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import { useCallback, useEffect, useSyncExternalStore } from "react";

/**
 * What the app does while this machine's host is out of the mesh (#2378): nothing until it is said, then it restarts
 * its own host once by itself (the desktop app's retry starts a new one and reattaches, #515), and only after that
 * offers Try again. A page with no host of its own to restart (a browser) offers nothing: the sentence says what to do.
 */
export type RecoveryStep = "none" | "restart" | "restarting" | "retry";

export interface RecoveryFacts {
  readonly shown: boolean;
  readonly canRestart: boolean;
  readonly attempted: boolean;
  readonly restarting: boolean;
}

export function recoveryStep({ shown, canRestart, attempted, restarting }: RecoveryFacts): RecoveryStep {
  if (!shown || !canRestart) return "none";
  if (restarting) return "restarting";
  return attempted ? "retry" : "restart";
}

interface Restart {
  readonly from: WeakRef<HcConnection>;
  readonly outage: MeshUplink;
  readonly pending: boolean;
  readonly failure: string | null;
}

// The desktop owns one restart across status bar remounts. A response can arrive after a healthy
// replacement has cleared the outage, or even after the next outage has started.
let attemptedFrom: Restart | undefined;
const snapshot = () => attemptedFrom;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(expected: Restart | undefined, next: Restart | undefined): boolean {
  if (attemptedFrom !== expected) return false;
  attemptedFrom = next;
  for (const listener of listeners) listener();
  return true;
}

/** Only a replacement needs a relay-only read: an uncommitted first join can disappear with its host. */
export const awaitingReplacementStatus = (connection: HcConnection): boolean =>
  attemptedFrom !== undefined && attemptedFrom.from.deref() !== connection;

export interface MeshRecovery {
  readonly step: RecoveryStep;
  readonly outage: MeshUplink | null;
  readonly failure: string | null;
  readonly retry: () => Promise<void>;
}

export function useMeshRecovery(
  connection: HcConnection,
  uplink: MeshUplink | undefined,
  shown: boolean,
  restart: (() => Promise<void>) | undefined,
): MeshRecovery {
  const previous = useSyncExternalStore(subscribe, snapshot);
  const up = restart !== undefined && uplink?.state === "up" && previous?.from.deref() !== connection;
  const active = restart !== undefined && !up ? previous : undefined;
  const outage = shown && uplink !== undefined ? uplink : (active?.outage ?? null);
  useEffect(() => {
    if (up && previous !== undefined) update(previous, undefined);
  }, [up, previous]);
  const retry = useCallback(async (): Promise<void> => {
    if (restart === undefined || outage === null || active?.pending) return;
    const attempt = { from: new WeakRef(connection), outage, pending: true, failure: null };
    if (!update(active, attempt)) return;
    let failure: string | null = null;
    try {
      await restart();
    } catch (error) {
      failure = messageOf(error);
    }
    update(attempt, { ...attempt, pending: false, failure });
  }, [connection, restart, outage, active]);
  // The IPC promise resolves when the old host exits, not when this page has reached its replacement.
  const step = recoveryStep({
    shown: outage !== null,
    canRestart: restart !== undefined,
    attempted: active !== undefined,
    restarting:
      active !== undefined &&
      (active.pending || (active.failure === null && (active.from.deref() === connection || !shown))),
  });
  useEffect(() => {
    if (step === "restart") void retry();
  }, [step, retry]);
  return { step, outage, failure: active?.failure ?? null, retry };
}
