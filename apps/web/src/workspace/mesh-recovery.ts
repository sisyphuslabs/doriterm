import type { MeshUplink } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import { useCallback, useEffect, useState } from "react";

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

/**
 * Whether this outage's automatic restart was made, kept for the page: the bar may mount again while the host restarts,
 * and a remount must not restart it again. An uplink that is up again ends the outage.
 */
let attemptedFrom: WeakRef<HcConnection> | undefined;

/** Only a replacement needs a relay-only read: an uncommitted first join can disappear with its host. */
export const awaitingReplacementStatus = (connection: HcConnection): boolean =>
  attemptedFrom !== undefined && attemptedFrom.deref() !== connection;

export interface MeshRecovery {
  readonly step: RecoveryStep;
  readonly failure: string | null;
  readonly retry: () => Promise<void>;
}

export function useMeshRecovery(
  connection: HcConnection,
  uplink: MeshUplink | undefined,
  shown: boolean,
  restart: (() => Promise<void>) | undefined,
): MeshRecovery {
  const [previous, setPrevious] = useState(attemptedFrom);
  const [restarting, setRestarting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const up = restart !== undefined && uplink?.state === "up";
  useEffect(() => {
    if (!up) return;
    attemptedFrom = undefined;
    setPrevious(undefined);
    setFailure(null);
  }, [up]);
  const retry = useCallback(async (): Promise<void> => {
    if (restart === undefined) return;
    attemptedFrom = new WeakRef(connection);
    setPrevious(attemptedFrom);
    setRestarting(true);
    try {
      await restart();
      setFailure(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setRestarting(false);
    }
  }, [connection, restart]);
  // The IPC promise resolves when the old host exits, not when this page has reached its replacement.
  const step = recoveryStep({
    shown,
    canRestart: restart !== undefined,
    attempted: previous !== undefined,
    restarting: restarting || (previous?.deref() === connection && failure === null),
  });
  useEffect(() => {
    if (step === "restart") void retry();
  }, [step, retry]);
  return { step, failure, retry };
}
