import type { TelemetryEnv } from "@doriface/telemetry";
import { startHostCrashReporting } from "./crash-reporting.ts";
import { DailyActive, realTimer, type StartTimer } from "./daily-active.ts";
import { HostEvents, type LaunchMode } from "./host-events.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";
import { LAUNCH_AGENT, servicePersistentOf, systemProbe } from "./service-persistent.ts";
import { HostUsageDay, type UplinkPhase } from "./usage-day.ts";

/**
 * How this host was started: by the desktop app (`bundled`), by hand from a terminal (`cli`), by the service install.sh
 * writes (`service`: systemd names every unit's process with `INVOCATION_ID`, launchd its job in `XPC_SERVICE_NAME`), or
 * otherwise headless (`standalone`). A terminal comes before the service check, since a desktop terminal can itself run
 * as a systemd unit and pass `INVOCATION_ID` on.
 */
export function launchModeOf(env: TelemetryEnv, stdinIsTty: boolean): LaunchMode {
  if (env["DORITERM_BUNDLED_HOST"] === "1") return "bundled";
  if (stdinIsTty) return "cli";
  if ((env["INVOCATION_ID"] ?? "") !== "" || env["XPC_SERVICE_NAME"] === LAUNCH_AGENT) return "service";
  return "standalone";
}

/** One flush at a time; a flush asked for while one runs runs once more after it, so a later event is not left behind. */
function serialFlush(telemetry: HostTelemetrySurface, log: (line: string) => void): () => void {
  let running = false;
  let again = false;
  const run = (): void => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    void telemetry
      .flush()
      .catch((error: unknown) => log(`telemetry: flush failed: ${String(error)}`))
      .finally(() => {
        running = false;
        if (!again) return;
        again = false;
        run();
      });
  };
  return run;
}

export interface HostTelemetry {
  readonly surface: HostTelemetrySurface;
  readonly events: HostEvents;
  readonly flush: () => void;
  /** The day's usage, which the host's parts count into through `events.usage`. */
  readonly usage: HostUsageDay;
}

/**
 * Opens the host's telemetry before its other parts, so they can record events and count usage: the surface, crash
 * reporting, and the events, each queued one followed by a flush. `start` records the host as started once it serves,
 * and starts the day's usage; it answers the stop.
 */
export function openHostTelemetry(
  stateDir: string,
  env: TelemetryEnv,
  log: (line: string) => void,
  started: (name: string, stop: () => unknown) => void,
) {
  const surface = new HostTelemetrySurface({ stateDir, env });
  const crashes = startHostCrashReporting({ telemetry: surface, env });
  started("crash reports", () => crashes.stop());
  const flush = serialFlush(surface, log);
  const usage = new HostUsageDay({
    stateDir,
    now: Date.now,
    preferencesChangedAt: () => surface.preferencesChangedAt(),
    send: (day) => events.hostUsageDay(day),
    log,
  });
  const events = new HostEvents(surface, flush, usage);
  const telemetry: HostTelemetry = { surface, events, flush, usage };
  const start = (host: Pick<HostStartOptions, "facts" | "uplink">): (() => void) =>
    startHostTelemetry(telemetry, { ...host, stateDir, env, log });
  return { ...telemetry, start };
}

export interface HostStartOptions {
  readonly stateDir: string;
  readonly env: TelemetryEnv;
  /** Whether this process reads a terminal; its own stdin unless a test answers it. */
  readonly stdinIsTty?: boolean | undefined;
  /** The relay uplink, whose line the day's up time and reconnects are counted from; none without a relay. */
  readonly uplink?: { watch(listener: (phase: UplinkPhase) => void): () => void } | undefined;
  /** This host's mesh and devices as it starts; read once for `host_started`, then by each `daily_active`. */
  readonly facts: () => { readonly meshMembers: number | undefined; readonly pairedDevices: number };
  readonly log: (line: string) => void;
  readonly now?: (() => number) | undefined;
  readonly timer?: StartTimer | undefined;
  /** Whether the host's service survives logout and reboot; read from this machine unless a test answers it. */
  readonly servicePersistent?: (() => boolean | undefined) | undefined;
}

/**
 * Records a started host: `host_started`, then `daily_active` now and on each UTC day while it runs, and its usage of
 * each day (a day that ended while it was stopped is sent now). A preferences change (a `telemetry enable` the CLI
 * told this host about, or the app's switch) ticks the day again, starts or deletes the usage count, and flushes what
 * the CLI queued, so a consent given while the host runs is sent without waiting for its next start. A forget drops the
 * day's count. Answers the stop.
 */
export function startHostTelemetry(telemetry: HostTelemetry, options: HostStartOptions): () => void {
  const { events, surface, flush, usage } = telemetry;
  const { stateDir, env, log } = options;
  try {
    const facts = options.facts();
    events.hostStarted({
      launchMode: launchModeOf(env, options.stdinIsTty ?? process.stdin.isTTY === true),
      meshEnabled: facts.meshMembers !== undefined,
      pairedDevices: facts.pairedDevices,
      servicePersistent: (options.servicePersistent ?? (() => servicePersistentOf(systemProbe(env))))(),
    });
  } catch (error) {
    // The files the facts read are the host's to report; the start goes on without this event.
    log(`telemetry: host started: ${String(error)}`);
  }
  const daily = new DailyActive({
    stateDir,
    now: options.now ?? Date.now,
    timer: options.timer ?? realTimer,
    send: (day) => events.dailyActive(day, options.facts().meshMembers),
    log,
  });
  daily.start();
  const stopUsage = usage.start(surface.status().analyticsAllowed, options.timer ?? realTimer);
  const unwatch = options.uplink?.watch((phase) => usage.uplink(phase));
  const unsubscribe = surface.onStatus((status) => {
    daily.tick();
    usage.consent(status.analyticsAllowed);
    if (status.analyticsAllowed) flush();
  });
  const unforget = surface.onForget(() => {
    usage.consent(false);
    usage.consent(surface.status().analyticsAllowed);
  });
  return () => {
    unsubscribe();
    unforget();
    unwatch?.();
    daily.stop();
    stopUsage();
  };
}
