import type { HcConnection } from "@doriface/client";
import { useCallback, useSyncExternalStore } from "react";
import { connectionStore } from "../connection/store.ts";
import { mirroredScreen, onMirroredScreen } from "../terminal/mirrored-screens.ts";
import { linkUp } from "./waiting-keys.ts";

/**
 * Whether a waiting agent's keys strip may show for `address`: its link is up and its view has painted the core's screen.
 * While the terminal is still connecting or reconnecting, no strip offers keys that cannot reach it.
 */
export function useAnswerable(connection: HcConnection, address: string): boolean {
  const up = useSyncExternalStore(
    (changed) => connectionStore.subscribe(changed),
    () => linkUp(connectionStore.entries(), connection),
  );
  const watch = useCallback((changed: () => void) => onMirroredScreen(address, changed), [address]);
  const painted = useSyncExternalStore(watch, () => mirroredScreen(address) !== undefined);
  return up && painted;
}
