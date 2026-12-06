/**
 * Launch-safety feature gate for client telemetry and diagnostics (#3471).
 *
 * Defaults to OFF until the collector schema pin (T1) and public privacy/telemetry notice pages (#3467) are live.
 * Can be enabled via build env (`VITE_DORITERM_TELEMETRY_ENABLED=1`) or an explicit runtime flag in E2E tests
 * (`globalThis.__DORITERM_TELEMETRY_ENABLED__ = true`).
 */
export const TELEMETRY_RUNTIME_FLAG = "__DORITERM_TELEMETRY_ENABLED__";

export const ENV_DISABLED_REASON = "Disabled by environment configuration.";

export const TELEMETRY_LINKS = {
  privacy: "https://doriterm.com/privacy/",
  telemetry: "https://doriterm.com/telemetry/",
} as const;

/** Whether client telemetry UI and collection are enabled in this build/runtime. Defaults to false. */
export function isTelemetryFeatureEnabled(scope: object = globalThis): boolean {
  if (Reflect.get(scope, TELEMETRY_RUNTIME_FLAG) === true) return true;
  if (Reflect.get(scope, TELEMETRY_RUNTIME_FLAG) === false) return false;
  const envFlag = typeof import.meta.env === "object" ? import.meta.env["VITE_DORITERM_TELEMETRY_ENABLED"] : undefined;
  return envFlag === "1" || envFlag === "true";
}

/** Whether the browser or environment advertises Do Not Track (`1`). */
export function isBrowserDoNotTrack(scope: object = globalThis): boolean {
  const nav: unknown = Reflect.get(scope, "navigator");
  if (typeof nav === "object" && nav !== null && Reflect.get(nav, "doNotTrack") === "1") return true;
  return Reflect.get(scope, "doNotTrack") === "1";
}
