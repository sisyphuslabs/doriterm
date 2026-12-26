import { Capacitor } from "@capacitor/core";
import {
  type CrashHandlers,
  type CrashReporter,
  crashReportingStateOf,
  createCrashReporter,
  type SentryBuild,
  type SentrySurface,
} from "@doriface/sentry";
import { isRecord, type TelemetryEnv, type TelemetryStatus } from "@doriface/telemetry";
import type { StorageLike } from "../storage/guarded.ts";
import { CRASH_ID_KEY, StorageInstallIdStore } from "./browser-stores.ts";
import { isNativeShell } from "../native/shell.ts";
import { setCrashSink } from "./crash-sink.ts";

type BuildEnv = Readonly<Record<string, unknown>>;

/** Which app this page runs in: the desktop app's window, the iOS or Android app, or a browser. */
export function crashSurface(scope: object = globalThis): SentrySurface {
  if (isRecord(Reflect.get(scope, "doriface"))) return "desktop-renderer";
  if (isNativeShell()) {
    const platform = Capacitor.getPlatform();
    if (platform === "ios") return "mobile-ios";
    if (platform === "android") return "mobile-android";
  }
  return "web";
}

/**
 * The DSN comes from the build (VITE_SENTRY_DSN, set only by the deploy and release workflows), so a development or
 * self-built bundle has none and never reports. The release names the same version and commit the source maps were
 * uploaded under (.github/workflows/deploy-web.yml, release.yml).
 */
export function webSentryBuild(env: BuildEnv, surface: SentrySurface, hostname: string): SentryBuild {
  const dsn =
    typeof env["VITE_SENTRY_DSN"] === "string" && env["VITE_SENTRY_DSN"] !== "" ? env["VITE_SENTRY_DSN"] : undefined;
  const version = String(env["VITE_BUILD_VERSION"] ?? "");
  const sha = String(env["VITE_BUILD_SHA"] ?? "");
  return {
    dsn,
    production: env["PROD"] === true,
    release: `doriterm-app@${version}${sha === "" ? "" : `+${sha.slice(0, 12)}`}`,
    environment: hostname.startsWith("staging.") ? "staging" : "production",
    surface,
  };
}

interface ErrorTarget {
  addEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
  removeEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
}

/** The page's uncaught errors and unhandled rejections, watched only while crash reporting runs. */
export function windowErrorHandlers(target: ErrorTarget): CrashHandlers {
  return (capture) => {
    const onError = (event: Event): void => {
      void capture(Reflect.get(event, "error") ?? Reflect.get(event, "message"));
    };
    const onRejection = (event: Event): void => {
      void capture(Reflect.get(event, "reason"));
    };
    target.addEventListener("error", onError);
    target.addEventListener("unhandledrejection", onRejection);
    return () => {
      target.removeEventListener("error", onError);
      target.removeEventListener("unhandledrejection", onRejection);
    };
  };
}

/** Starts crash reporting that follows the consent store: off until crash reports are chosen, off again on opt-out. */
export function startCrashReporting(input: {
  readonly store: {
    readonly snapshot: { readonly status: TelemetryStatus };
    subscribe(listener: () => void): unknown;
  };
  readonly env: TelemetryEnv;
  readonly storage: StorageLike;
  readonly build: SentryBuild;
  readonly target: ErrorTarget;
  readonly fetch?: ((input: string, init: RequestInit) => Promise<Response>) | undefined;
}): CrashReporter {
  const started = createCrashReporter({
    build: input.build,
    env: input.env,
    crashIds: new StorageInstallIdStore(input.storage, CRASH_ID_KEY),
    fetch: input.fetch,
    handlers: windowErrorHandlers(input.target),
  });
  const apply = (): void => started.apply(crashReportingStateOf(input.store.snapshot.status));
  apply();
  input.store.subscribe(apply);
  setCrashSink((error) => started.capture(error));
  return started;
}
