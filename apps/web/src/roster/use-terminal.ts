import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { rosterFor } from "./rosters.ts";

const unwatched = (): (() => void) => () => undefined;

/**
 * One stable value from a terminal as it stands now. The pane renders only when that value changes
 * (#2607). A reader that is not `watching` (a pane nobody can see) is told of nothing, so it renders for no change,
 * and reads the terminal as it stands the moment it watches again.
 */
export function useTerminal<T>(
  connection: HcConnection,
  address: string,
  select: (terminal: Terminal) => T,
  watching = true,
): T | undefined {
  const roster = useMemo(() => rosterFor(connection), [connection]);
  const subscribe = useCallback(
    (listener: () => void) => (watching ? roster.live.subscribeTo(address, listener) : unwatched()),
    [roster, address, watching],
  );
  return useSyncExternalStore(subscribe, () => {
    const terminal = roster.live.get(address);
    return terminal === undefined ? undefined : select(terminal);
  });
}
