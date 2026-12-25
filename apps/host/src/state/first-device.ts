import type { DeviceStore } from "./devices.ts";
import type { MeshStore } from "./mesh.ts";

export const PAIRED_ALREADY =
  "a device is paired with this host already: run doriface-host pair in a terminal, which asks you before anything connects";

/** Whether anything is connected to this host for good: a paired device, or another member of its mesh. */
export const anyPaired = (devices: DeviceStore, mesh: MeshStore | undefined): boolean =>
  devices.list().length > 0 || (mesh?.authorizeIndex()?.memberCount ?? 0) > 1 || mesh?.unreadable() !== undefined;
