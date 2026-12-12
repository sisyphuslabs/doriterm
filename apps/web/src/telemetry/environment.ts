import { Capacitor } from "@capacitor/core";
import type { TelemetryEnv, TelemetryOsType } from "@doriface/telemetry";
import { isNativeShell } from "../native/shell.ts";
import { safeServiceVersion } from "./event-mapping.ts";
import { isBrowserDoNotTrack } from "./feature-flag.ts";

/** What this surface is, as the telemetry resource names it: its OS, its build, its channel, and its traffic class. */

export function detectOsType(scope: object = globalThis): TelemetryOsType {
  const nav: unknown = Reflect.get(scope, "navigator");
  const ua = typeof nav === "object" && nav !== null ? String(Reflect.get(nav, "userAgent") ?? "") : "";
  if (isNativeShell()) {
    const cap = Capacitor.getPlatform();
    if (cap === "ios") return "ios";
    if (cap === "android") return "android";
  }
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Mac OS X|Macintosh/i.test(ua)) return "darwin";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux/i.test(ua)) return "linux";
  return "other";
}

export function detectAppVersion(scope: object = globalThis): string {
  const bridge: unknown = Reflect.get(scope, "doriface");
  const desktopVersion: unknown =
    typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "version") : undefined;
  if (typeof desktopVersion === "string" && desktopVersion !== "") return safeServiceVersion(desktopVersion);
  const envVersion = typeof import.meta.env === "object" ? String(import.meta.env["VITE_BUILD_VERSION"] ?? "") : "";
  return safeServiceVersion(envVersion);
}

export function detectChannel(): string {
  if (typeof import.meta.env === "object" && import.meta.env.DEV) return "dev";
  const version = detectAppVersion();
  if (version.includes("-beta.")) return "beta";
  if (version.includes("-nightly.")) return "nightly";
  return "stable";
}

/** `omo.provider`: who delivers this surface's notices. */
export function noticeProvider(desktop: boolean): "webpush" | "apns" | "fcm" | "desktop" {
  if (desktop) return "desktop";
  if (isNativeShell()) return Capacitor.getPlatform() === "android" ? "fcm" : "apns";
  return "webpush";
}

export function browserTelemetryEnv(scope: object = globalThis): TelemetryEnv {
  const env = typeof import.meta.env === "object" ? import.meta.env : undefined;
  const traffic = String(env?.["VITE_DORITERM_TRAFFIC"] ?? "");
  return {
    ...(isBrowserDoNotTrack(scope) ? { DO_NOT_TRACK: "1" } : {}),
    ...(traffic === "test" ? { DORITERM_TEST: "1" } : {}),
    ...(traffic === "internal" || (traffic === "" && env?.DEV === true) ? { DORITERM_TRAFFIC_CLASS: "internal" } : {}),
  };
}
