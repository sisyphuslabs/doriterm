import {
  isRecord,
  parseTelemetryPreferences,
  type TelemetryAttributes,
  type TelemetryClient,
  type TelemetryPreferences,
  type TelemetryStatus,
  type TrackResult,
} from "@doriface/telemetry";
import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";
import type { DesktopHostSync, DesktopTelemetryForgetAnswer, DesktopTelemetrySetAnswer } from "../shared/telemetry.ts";

export interface TelemetryIpcDeps {
  readonly origin: string;
  readonly client: Pick<TelemetryClient, "status" | "syncPreferences" | "track" | "forget">;
  readonly savePreferences: (preferences: TelemetryPreferences) => Promise<DesktopHostSync>;
  readonly forgetHost: () => Promise<boolean>;
  readonly flushSoon: () => void;
  /** Every status a preferences change produces, so crash reporting follows the choice at once. */
  readonly onStatus?: ((status: TelemetryStatus) => void) | undefined;
}

export interface TelemetryHandlers {
  status(event: IpcSender): TelemetryStatus;
  setPreferences(event: IpcSender, candidate: unknown): Promise<DesktopTelemetrySetAnswer>;
  forget(event: IpcSender): Promise<DesktopTelemetryForgetAnswer>;
  track(event: IpcSender, eventName: unknown, attributes: unknown): TrackResult;
}

function parseAttributes(value: unknown): TelemetryAttributes | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean") return undefined;
    out[key] = item;
  }
  return out;
}

/** Origin-checked Desktop telemetry IPC; the main-process client's consent gate decides every send. */
export function telemetryHandlers(deps: TelemetryIpcDeps): TelemetryHandlers {
  return {
    status(event) {
      assertAppFrame(event, deps.origin);
      return deps.client.status();
    },
    async setPreferences(event, candidate) {
      assertAppFrame(event, deps.origin);
      const preferences = parseTelemetryPreferences(candidate);
      if (preferences === undefined) {
        return { status: deps.client.status(), hostSync: { state: "unavailable", reason: "invalid preferences" } };
      }
      const hostSync = await deps.savePreferences(preferences);
      const status = deps.client.syncPreferences();
      deps.onStatus?.(status);
      return { status, hostSync };
    },
    async forget(event) {
      assertAppFrame(event, deps.origin);
      const result = await deps.client.forget();
      return { result, hostForgotten: await deps.forgetHost() };
    },
    track(event, eventName, attributes) {
      assertAppFrame(event, deps.origin);
      const parsed = parseAttributes(attributes);
      if (typeof eventName !== "string" || parsed === undefined) {
        return { kind: "invalid", error: "invalid telemetry event payload" };
      }
      const result = deps.client.track(eventName, parsed);
      if (result.kind === "queued") deps.flushSoon();
      return result;
    },
  };
}
