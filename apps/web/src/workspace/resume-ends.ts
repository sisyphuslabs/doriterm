import { messageOf } from "@doriface/protocol";
import { useCommittedRef } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import type { MachineView, Terminal } from "@doriface/protocol";
import { useEffect } from "react";
import { type PendingEnd, type PendingEnds, resumeOf, routedPendingEnds } from "./pending-ends.ts";
import { endSession, isGone, sessionCalls, type SessionCalls } from "./session-actions.ts";

/**
 * Sees through the Ends a closed page left unfinished: one whose calls never left that page ends its program now, one
 * whose program ended is removed, and one about a program that is gone or replaced is dropped. An End that fails here
 * stays pending for the next connection.
 */
export async function resumeEnds(
  ends: PendingEnds,
  get: (address: string) => Promise<Pick<Terminal, "state" | "pid" | "created_ms">>,
  calls: SessionCalls,
  stillWanted: () => boolean = () => true,
): Promise<void> {
  // Check each session just before acting. The connection may change while its details are in flight.
  const pending = ends.list();
  const resume = async (index: number): Promise<void> => {
    const end = pending[index];
    if (end === undefined || !stillWanted()) return;
    try {
      const terminal = await get(end.address);
      if (!stillWanted()) return;
      const step = resumeOf(end, terminal);
      if (step === "end") await endSession(calls, end.address);
      else if (step === "remove") await calls.rm({ terminal: end.address });
      ends.remove(end.address, end);
    } catch (cause) {
      if (!stillWanted()) return;
      if (isGone(cause)) ends.remove(end.address, end);
      else {
        const reason = messageOf(cause);
        console.error(`finish the End of ${end.address} later: ${reason}`);
      }
    }
    return resume(index + 1);
  };
  return resume(0);
}

/**
 * Ends a session with its End kept in `ends` until it settles, so a page closed before End's calls leave it has the
 * next page finish it. Settled either way, the record goes: after "The session did not end" the session is the
 * person's to keep or end again, never a later page's.
 */
export function recordedEnd(ends: PendingEnds, end: PendingEnd, calls: SessionCalls): Promise<void> {
  ends.add(end);
  return endSession(calls, end.address).finally(() => ends.remove(end.address, end));
}

/**
 * Once per connection, finishes the Ends this browser asked of its core, or of a machine it reaches, that a closed page
 * left unfinished. It waits for the first machine list (`machines` undefined until then), so an End kept with an added
 * machine's core is found by that machine's address on this route (#2288). If that first list failed, it runs once with
 * the connected core alone: an added machine's Ends stay kept and are finished on the next connection.
 */
export function useResumeEnds(connection: HcConnection, machines: readonly MachineView[] | undefined): void {
  const listed = machines !== undefined;
  const route = useCommittedRef(machines);
  useEffect(() => {
    if (!listed) return undefined;
    let current = true;
    void resumeEnds(
      routedPendingEnds({ core: connection.hello.core.id, machines: route.current ?? [] }),
      (address) => connection.call("terminal.get", { terminal: address }),
      sessionCalls(connection),
      () => current && !connection.closed,
    );
    return () => {
      current = false;
    };
  }, [connection, listed, route]);
}
