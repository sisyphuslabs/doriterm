import {
  type CrashReporter,
  crashReportingStateOf,
  createCrashReporter,
  type FatalTarget,
  fatalExceptionHandlers,
  type SentryBuild,
} from "@doriface/sentry";
import type { InstallIdStore, TelemetryEnv } from "@doriface/telemetry";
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

export interface HostCrashReportingOptions {
  readonly telemetry: Pick<HostTelemetrySurface, "status" | "onStatus"> & { readonly crashIds: InstallIdStore };
  readonly env: TelemetryEnv;
  readonly build?: SentryBuild | undefined;
  readonly fetch?: ((input: string, init: RequestInit) => Promise<Response>) | undefined;
  readonly process?: FatalTarget | undefined;
  readonly exit?: ((code: number) => void) | undefined;
  readonly log?: ((error: unknown) => void) | undefined;
}

/**
 * Crash reports for the host, following its telemetry preferences: nothing is reported until crash reports are turned
 * on (Settings through the Desktop app, or `doriface-host telemetry enable`), and turning them off stops the client and
 * removes its hook. `stop()` also stops following the preferences, so a later change cannot start it again. An
 * uncaught exception is reported and flushed before the host exits with 1 (fatalExceptionHandlers).
 */
export function startHostCrashReporting(options: HostCrashReportingOptions): CrashReporter {
  const reporter = createCrashReporter({
    build: options.build ?? HOST_SENTRY_BUILD,
    env: options.env,
    crashIds: options.telemetry.crashIds,
    fetch: options.fetch,
    handlers: fatalExceptionHandlers(
      options.process ?? process,
      options.exit ?? ((code) => process.exit(code)),
      options.log,
    ),
  });
  reporter.apply(crashReportingStateOf(options.telemetry.status()));
  const unfollow = options.telemetry.onStatus((status) => reporter.apply(crashReportingStateOf(status)));
  return {
    get running() {
      return reporter.running;
    },
    apply: (state) => reporter.apply(state),
    capture: (error) => reporter.capture(error),
    flush: () => reporter.flush(),
    async stop() {
      unfollow();
      await reporter.stop();
    },
  };
}
