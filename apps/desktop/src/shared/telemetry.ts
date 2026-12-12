import type { ClientForgetResult, TelemetryStatus } from "@doriface/telemetry";

export const TelemetryChannel = {
  status: "doriface:telemetry-status",
  setPreferences: "doriface:telemetry-set-preferences",
  forget: "doriface:telemetry-forget",
  track: "doriface:telemetry-track",
} as const;

/** Whether the bundled `doriface-host` took a preferences change; `idle` when no host is running yet. */
export type DesktopHostSync =
  | { readonly state: "synced" }
  | { readonly state: "idle" }
  | { readonly state: "unavailable"; readonly reason: string };

export interface DesktopTelemetrySetAnswer {
  readonly status: TelemetryStatus;
  readonly hostSync: DesktopHostSync;
}

export interface DesktopTelemetryForgetAnswer {
  readonly result: ClientForgetResult;
  readonly hostForgotten: boolean;
}

/** The renderer's view of Desktop telemetry; answers cross a process boundary, so the renderer parses them. */
export interface TelemetryBridge {
  readonly telemetry?: {
    status(): Promise<unknown>;
    setPreferences(preferences: unknown): Promise<unknown>;
    forget(): Promise<unknown>;
    track(eventName: string, attributes: unknown): Promise<unknown>;
  };
}
