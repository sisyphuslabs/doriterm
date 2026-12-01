import type { MachineStateName } from "./devices-model.ts";

/** A machine state's chip tone, shared by the list's rows and the map's detail. */
export const MACHINE_TONE: Readonly<Record<MachineStateName, "done" | "working" | "blocked" | "neutral">> = {
  connected: "done",
  connecting: "working",
  needs_login: "blocked",
  unreachable: "neutral",
};
