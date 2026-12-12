import { ipcMain } from "electron";
import { TelemetryChannel } from "../shared/telemetry.ts";
import { telemetryHandlers, type TelemetryIpcDeps } from "./ipc-telemetry-handlers.ts";

export type { TelemetryIpcDeps } from "./ipc-telemetry-handlers.ts";

export function registerTelemetryIpc(deps: TelemetryIpcDeps): void {
  const handlers = telemetryHandlers(deps);
  ipcMain.handle(TelemetryChannel.status, (event) => handlers.status(event));
  ipcMain.handle(TelemetryChannel.setPreferences, (event, candidate: unknown) =>
    handlers.setPreferences(event, candidate),
  );
  ipcMain.handle(TelemetryChannel.forget, (event) => handlers.forget(event));
  ipcMain.handle(TelemetryChannel.track, (event, eventName: unknown, attributes: unknown) =>
    handlers.track(event, eventName, attributes),
  );
}
