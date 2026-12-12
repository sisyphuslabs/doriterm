import {
  isRecord,
  parseClientForgetResult,
  parseTelemetryStatus,
  type TelemetryAttributes,
  type TelemetryPreferences,
} from "@doriface/telemetry";
import { bridgeMethod } from "./bridge.ts";
import { DISABLED_TELEMETRY_STATUS, type HostSyncStatus, type TelemetryBackend } from "../telemetry/consent.ts";

function parseHostSync(value: unknown): HostSyncStatus {
  if (!isRecord(value)) return { state: "unavailable", reason: "the desktop app returned no sync status" };
  const { state, reason } = value;
  if (state === "synced" || state === "idle") return { state };
  return { state: "unavailable", reason: typeof reason === "string" ? reason : "host sync failed" };
}

/**
 * Desktop telemetry through the main process, which owns the one SDK client, the saved preferences, and the bundled
 * Host propagation. Null outside the desktop app or in a shell predating the telemetry bridge.
 */
export function desktopTelemetryBackend(scope: object = globalThis): TelemetryBackend | null {
  const bridge: unknown = Reflect.get(scope, "doriface");
  const api: unknown = isRecord(bridge) ? bridge["telemetry"] : undefined;
  if (!isRecord(api)) return null;
  const call = (name: string): ((...args: unknown[]) => Promise<unknown>) | null => {
    const fn: unknown = api[name];
    return typeof fn === "function" ? async (...args) => Reflect.apply(fn, api, args) : null;
  };
  const status = call("status");
  const setPreferences = call("setPreferences");
  const forget = call("forget");
  const track = call("track");
  if (status === null || setPreferences === null || forget === null || track === null) return null;
  return {
    desktop: true,
    initial: DISABLED_TELEMETRY_STATUS,
    async status() {
      return parseTelemetryStatus(await status()) ?? DISABLED_TELEMETRY_STATUS;
    },
    async setPreferences(preferences: TelemetryPreferences) {
      const answer = await setPreferences(preferences);
      const parsed = isRecord(answer) ? parseTelemetryStatus(answer["status"]) : undefined;
      return {
        status: parsed ?? DISABLED_TELEMETRY_STATUS,
        hostSync: parseHostSync(isRecord(answer) ? answer["hostSync"] : undefined),
      };
    },
    async forget() {
      const answer = await forget();
      const result = isRecord(answer) ? parseClientForgetResult(answer["result"]) : undefined;
      if (result === undefined) throw new Error("the desktop app returned no forget result");
      return { result, hostForgotten: isRecord(answer) && answer["hostForgotten"] === true };
    },
    async track(eventName: string, attributes: TelemetryAttributes) {
      // The main process answers with its client's TrackResult; only a queued one counts as sent.
      try {
        const answer = await track(eventName, attributes);
        return isRecord(answer) && answer["kind"] === "queued";
      } catch (error) {
        console.error(`telemetry track: ${String(error)}`);
        return false;
      }
    },
  };
}

/** Opens a policy/notice link via Desktop `openExternal` when available, else in a new browser tab. */
export function openPolicyLink(href: string, scope: object = globalThis): void {
  const openExternal = bridgeMethod("openExternal", scope);
  if (openExternal !== null) {
    const result = openExternal(href);
    if (result instanceof Promise) result.catch((error: unknown) => console.error(`openExternal: ${String(error)}`));
    return;
  }
  const openFn: unknown = Reflect.get(scope, "open");
  if (typeof openFn === "function") Reflect.apply(openFn, scope, [href, "_blank", "noopener,noreferrer"]);
}
