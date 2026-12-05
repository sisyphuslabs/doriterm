import { type CrashReporter, createCrashReporter, type SentryBuild } from "@doriface/sentry";
import type { TelemetryEnv } from "@doriface/telemetry";
import { HOST_VERSION } from "../host-types.ts";
import type { HostTelemetrySurface } from "./host-telemetry.ts";

/** Set by apps/desktop/scripts/build-host.ts (`bun build --define`) for a release build only, from SENTRY_DSN_HOST. */
declare const DORIFACE_SENTRY_DSN: string | undefined;

/** A release build carries the DSN; a local, CI or self-built host has none and so never reports. */
export const HOST_SENTRY_BUILD: SentryBuild = {
  dsn: typeof DORIFACE_SENTRY_DSN === "string" ? DORIFACE_SENTRY_DSN : undefined,
  production: typeof DORIFACE_SENTRY_DSN === "string",
  release: `doriterm-host@${HOST_VERSION}`,
  environment: "production",
  surface: "host",
};

/** The process's uncaught-exception hook; the running process unless a test passes its own emitter. */
export interface CrashHookTarget {
  on(event: "uncaughtExceptionMonitor", listener: (error: Error) => void): unknown;
  off(event: "uncaughtExceptionMonitor", listener: (error: Error) => void): unknown;
}

export interface HostCrashReportingOptions {
  readonly telemetry: HostTelemetrySurface;
  readonly env: TelemetryEnv;
  readonly build?: SentryBuild | undefined;
  readonly fetch?: ((input: string, init: RequestInit) => Promise<Response>) | undefined;
  readonly process?: CrashHookTarget | undefined;
}

/**
 * Crash reports for the host, following its telemetry preferences: nothing is reported until crash reports are turned
 * on (Settings through the Desktop app, or `doriface-host telemetry enable`), and turning them off stops the client and
 * removes its hook. Uncaught exceptions are watched through `uncaughtExceptionMonitor`, which leaves the process's own
 * crash behaviour unchanged.
 */
export function startHostCrashReporting(options: HostCrashReportingOptions): CrashReporter {
  const target = options.process ?? process;
  const reporter = createCrashReporter({
    build: options.build ?? HOST_SENTRY_BUILD,
    env: options.env,
    fetch: options.fetch,
    handlers: (capture) => {
      const monitor = (error: Error): void => capture(error);
      target.on("uncaughtExceptionMonitor", monitor);
      return () => target.off("uncaughtExceptionMonitor", monitor);
    },
  });
  reporter.apply(options.telemetry.status());
  options.telemetry.onStatus((status) => reporter.apply(status));
  return reporter;
}
