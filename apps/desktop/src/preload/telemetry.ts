import { ipcRenderer } from "electron";
import { TelemetryChannel, type TelemetryBridge } from "../shared/telemetry.ts";

export const telemetry: NonNullable<TelemetryBridge["telemetry"]> = {
  status: () => ipcRenderer.invoke(TelemetryChannel.status),
  setPreferences: (preferences) => ipcRenderer.invoke(TelemetryChannel.setPreferences, preferences),
  forget: () => ipcRenderer.invoke(TelemetryChannel.forget),
  track: (eventName, attributes) => ipcRenderer.invoke(TelemetryChannel.track, eventName, attributes),
};
