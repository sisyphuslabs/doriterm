import type { HcConnection } from "@doriface/client";
import { useSyncExternalStore } from "react";
import { attachedMachineName } from "./hello-name.ts";
import { connectionStore } from "./store.ts";

export const machineName = (connection: HcConnection): string =>
  attachedMachineName(connection, connectionStore.entries());

/** A roster rename changes the label without replacing the connection. */
export function useMachineName(connection: HcConnection | null): string {
  const read = () => (connection === null ? "" : machineName(connection));
  return useSyncExternalStore(connectionStore.subscribe, read, read);
}
