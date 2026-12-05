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
import { isCiOrTestEnv, isSentryDisabledByEnv } from "@doriface/telemetry";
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
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Installs the surface's crash hooks (window error events, the process's uncaught exceptions) and returns their removal. */
export type CrashHandlers = (capture: (error: unknown) => void) => () => void;

export interface CrashReporterOptions {
  readonly build: SentryBuild;
  readonly env: Readonly<Record<string, string | undefined>>;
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

class ErrorOnlyClient extends Client<ClientOptions> {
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

function clientOptions(build: SentryBuild, transport: ClientOptions["transport"]): ClientOptions {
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
    beforeSend: (event) => scrubEvent(event, surface),
    beforeSendTransaction: () => null,
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  };
}

export function createCrashReporter(options: CrashReporterOptions): CrashReporter {
  const fetchImpl: Fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  let client: ErrorOnlyClient | undefined;
  let uninstall: (() => void) | undefined;
  const capture = (error: unknown): void => {
    client?.captureException(error);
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
        void halt()?.close(0);
        return;
      }
      if (client !== undefined) return;
      client = ErrorOnlyClient.create(clientOptions(options.build, fetchTransport(fetchImpl)));
      client.init();
      uninstall = options.handlers?.(capture);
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
