import {
  type CrashHookTarget,
  type CrashReporter,
  crashReportingStateOf,
  createCrashReporter,
  type SentryBuild,
  uncaughtExceptionHandlers,
} from "@doriface/sentry";
import type { InstallIdStore, TelemetryEnv, TelemetryStatus } from "@doriface/telemetry";

/** Set by apps/desktop/scripts/build.ts (`define`) for a release build only, from SENTRY_DSN_APP. */
declare const DORIFACE_SENTRY_DSN: string | undefined;

export const desktopSentryBuild = (version: string): SentryBuild => ({
  dsn: typeof DORIFACE_SENTRY_DSN === "string" ? DORIFACE_SENTRY_DSN : undefined,
  production: typeof DORIFACE_SENTRY_DSN === "string",
  release: `doriterm-app@${version}`,
  environment: "production",
  surface: "desktop-main",
});

/**
 * Crash reports for the main process, following the consent the app saved: off until the user turns crash reports on,
 * and off again the moment they turn them off (the IPC handler passes every new status to `apply`).
 */
export function startDesktopCrashReporting(input: {
  readonly status: TelemetryStatus;
  readonly env: TelemetryEnv;
  readonly crashIds: InstallIdStore;
  readonly build: SentryBuild;
  readonly process?: CrashHookTarget | undefined;
}): CrashReporter {
  const reporter = createCrashReporter({
    build: input.build,
    env: input.env,
    crashIds: input.crashIds,
    handlers: uncaughtExceptionHandlers(input.process ?? process),
  });
  reporter.apply(crashReportingStateOf(input.status));
  return reporter;
}
