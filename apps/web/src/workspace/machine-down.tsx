import type { HcConnection } from "@doriface/client";
import type { MachineView } from "@doriface/protocol";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { machineLines } from "../terminal/machine-lines.ts";
import { machineCause } from "../roster/machine-cause.ts";
import { ACTION_GRACE_MS } from "../roster/machine-grace.ts";

/**
 * Why a machine's line is down, once it has been down for the grace (#2464): hc's `why` in the words the machine's
 * offline notice uses, while hc keeps redialing. Null within the grace, and while the machine is not read down.
 */
export function machineDownWhy(
  line: Pick<MachineView, "name" | "state" | "why"> | undefined,
  downFor: number | undefined,
): string | null {
  if (line === undefined || downFor === undefined || downFor < ACTION_GRACE_MS) return null;
  // A redial under way reads connecting; the cause is the line's last refusal, said as the offline notice says it.
  return machineCause({ name: line.name, state: "unreachable", why: line.why ?? null })?.detail ?? null;
}

/** machineDownWhy for a machine on that connection as its line is read now, moved on when the grace ends. */
export function useMachineDownWhy(connection: HcConnection, machine: string): string | null {
  const subscribe = useCallback((changed: () => void) => machineLines.subscribe(changed), []);
  const since = useSyncExternalStore(subscribe, () => machineLines.downSince(connection, machine));
  const line = useSyncExternalStore(subscribe, () => machineLines.line(connection, machine));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (since === undefined) return undefined;
    const left = since + ACTION_GRACE_MS - Date.now();
    if (left <= 0) return setNow(Date.now());
    const timer = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(timer);
  }, [since]);
  return machineDownWhy(line, since === undefined ? undefined : Math.max(now, Date.now()) - since);
}
