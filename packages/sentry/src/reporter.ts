import { defaultStackParser } from "@sentry/browser";
import {
  type BaseTransportOptions,
  Client,
  type ClientOptions,
  createTransport,
  dedupeIntegration,
  type Event,
  type EventHint,
  eventFromMessage,
  eventFromUnknownInput,
  linkedErrorsIntegration,
  type ParameterizedString,
  resolvedSyncPromise,
  type SeverityLevel,
  type Transport,
} from "@sentry/core";
import { type InstallIdStore, isCiOrTestEnv, isSentryDisabledByEnv, type TelemetryStatus } from "@doriface/telemetry";
import { scrubBreadcrumb, scrubEvent, type SentrySurface } from "./scrub.ts";

export interface SentryBuild {
  /** Injected into production builds only; absent in development, CI and self-built binaries. */
  readonly dsn?: string | undefined;
  readonly production: boolean;
  readonly release: string;
  readonly environment: string;
  readonly surface: SentrySurface;
}

/** What the surface's consent store says, read from its `TelemetryStatus`. */
export interface CrashReportingState {
  readonly featureEnabled: boolean;
  readonly sentryAllowed: boolean;
  /** True only while crash reports are allowed and the person agreed to carry the random crash id. */
  readonly crashIdAllowed: boolean;
}

/** The reporter's state from a surface's status: the id needs both reports allowed and a yes. */
export function crashReportingStateOf(
  status: Pick<TelemetryStatus, "featureEnabled" | "sentryAllowed" | "crashId">,
): CrashReportingState {
  return {
    featureEnabled: status.featureEnabled,
    sentryAllowed: status.sentryAllowed,
    crashIdAllowed: status.sentryAllowed && status.crashId === "agreed",
  };
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Installs the surface's crash hooks (window error events, the process's uncaught exceptions) and returns their removal. */
export type CrashHandlers = (report: (error: unknown) => Promise<void>) => () => void;

/** How long a fatal error waits for its report to leave before the process exits anyway. */
export const FATAL_FLUSH_MS = 2_000;

export interface FatalTarget {
  on(event: "uncaughtException", listener: (error: Error) => void): unknown;
  off(event: "uncaughtException", listener: (error: Error) => void): unknown;
}

/**
 * For a process that exits on an uncaught exception (the host): while reporting runs, the error is printed as the
 * runtime would, its report is sent and flushed for at most FATAL_FLUSH_MS, and the process then exits with 1, as it
 * would have without the hook. A report started from `uncaughtExceptionMonitor` would die with the process unsent.
 */
export function fatalExceptionHandlers(
  target: FatalTarget,
  exit: (code: number) => void,
  log: (error: unknown) => void = (error) => console.error(error),
): CrashHandlers {
  return (report) => {
    let exiting = false;
    const onFatal = async (fatal: Error): Promise<void> => {
      log(fatal);
      // A second error thrown while the first report flushes is printed only: one report, one exit.
      if (exiting) return;
      exiting = true;
      try {
        await report(fatal);
      } finally {
        exit(1);
      }
    };
    target.on("uncaughtException", onFatal);
    return () => target.off("uncaughtException", onFatal);
  };
}

/** A process whose uncaught exceptions are watched; `uncaughtExceptionMonitor` leaves its own crash behaviour as it is. */
export interface CrashHookTarget {
  on(event: "uncaughtExceptionMonitor", listener: (error: Error) => void): unknown;
  off(event: "uncaughtExceptionMonitor", listener: (error: Error) => void): unknown;
}

export function uncaughtExceptionHandlers(target: CrashHookTarget): CrashHandlers {
  return (capture) => {
    const monitor = (error: Error): void => {
      void capture(error);
    };
    target.on("uncaughtExceptionMonitor", monitor);
    return () => target.off("uncaughtExceptionMonitor", monitor);
  };
}

export interface CrashReporterOptions {
  readonly build: SentryBuild;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** This install's random id, for crash reports alone: made with the first report, deleted once reports are off. */
  readonly crashIds: InstallIdStore;
  readonly fetch?: Fetch | undefined;
  readonly handlers?: CrashHandlers | undefined;
}

export interface CrashReporter {
  readonly running: boolean;
  apply(state: CrashReportingState): void;
  capture(error: unknown): void;
  flush(): Promise<void>;
  stop(): Promise<void>;
}

/** Every gate that keeps a report on the device; all must pass before a client even exists. */
export function crashReportingAllowed(
  build: SentryBuild,
  env: Readonly<Record<string, string | undefined>>,
  state: CrashReportingState,
): boolean {
  return (
    build.production &&
    build.dsn !== undefined &&
    build.dsn !== "" &&
    state.featureEnabled &&
    state.sentryAllowed &&
    !isSentryDisabledByEnv(env) &&
    !isCiOrTestEnv(env)
  );
}

class ErrorOnlyClient extends Client {
  static create(options: ClientOptions): ErrorOnlyClient {
    return new ErrorOnlyClient(options);
  }

  override eventFromException(exception: unknown, hint?: EventHint): PromiseLike<Event> {
    return resolvedSyncPromise(eventFromUnknownInput(this, defaultStackParser, exception, hint));
  }

  override eventFromMessage(message: ParameterizedString, level?: SeverityLevel, hint?: EventHint): PromiseLike<Event> {
    return resolvedSyncPromise(eventFromMessage(defaultStackParser, message, level, hint));
  }
}

function fetchTransport(fetchImpl: Fetch): (options: BaseTransportOptions) => Transport {
  return (options) =>
    createTransport(options, async (request) => {
      const response = await fetchImpl(options.url, {
        method: "POST",
        body: request.body,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      return {
        statusCode: response.status,
        headers: {
          "x-sentry-rate-limits": response.headers.get("x-sentry-rate-limits"),
          "retry-after": response.headers.get("retry-after"),
        },
      };
    });
}

function clientOptions(
  build: SentryBuild,
  transport: ClientOptions["transport"],
  crashId: () => string | undefined,
): ClientOptions {
  const { surface } = build;
  return {
    dsn: build.dsn,
    release: build.release,
    environment: build.environment,
    transport,
    stackParser: defaultStackParser,
    integrations: [dedupeIntegration(), linkedErrorsIntegration()],
    tracesSampleRate: 0,
    sendClientReports: false,
    maxBreadcrumbs: 20,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    beforeSend: (event) => scrubEvent(event, surface, crashId()),
    beforeSendTransaction: () => null,
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  };
}

export function createCrashReporter(options: CrashReporterOptions): CrashReporter {
  const fetchImpl: Fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  let client: ErrorOnlyClient | undefined;
  // Follows the consent store without a restart: true only after the person said yes to the crash id.
  let crashIdAllowed = false;
  let uninstall: (() => void) | undefined;
  const capture = (error: unknown): void => {
    client?.captureException(error);
  };

  const report = async (error: unknown): Promise<void> => {
    const current = client;
    if (current === undefined) return;
    current.captureException(error);
    await current.flush(FATAL_FLUSH_MS);
  };

  const halt = (): ErrorOnlyClient | undefined => {
    const stopped = client;
    client = undefined;
    uninstall?.();
    uninstall = undefined;
    return stopped;
  };

  return {
    get running() {
      return client !== undefined;
    },
    apply(state) {
      if (!crashReportingAllowed(options.build, options.env, state)) {
        crashIdAllowed = false;
        void halt()?.close(0);
        options.crashIds.remove();
        return;
      }
      const allowed = state.crashIdAllowed;
      crashIdAllowed = allowed;
      if (!allowed) options.crashIds.remove();
      if (client !== undefined) return;
      client = ErrorOnlyClient.create(
        clientOptions(options.build, fetchTransport(fetchImpl), () =>
          crashIdAllowed ? options.crashIds.readOrCreate() : undefined,
        ),
      );
      client.init();
      uninstall = options.handlers?.(report);
    },
    capture,
    async flush() {
      await client?.flush(2000);
    },
    async stop() {
      await halt()?.close(0);
    },
  };
}
