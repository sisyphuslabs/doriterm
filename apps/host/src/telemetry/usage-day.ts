import { IDLE_TIMEOUT_MS } from "@doriface/relay-client";
import type { TrackResult } from "@doriface/telemetry";
import { DAY_MS, DayMarker, type StartTimer, utcDay } from "./daily-active.ts";
import {
  addDevice,
  type DayUsage,
  freshUsage,
  type HostUsageSummary,
  summaryOf,
  type UsageCount,
  UsageFile,
  type UsageRecorder,
  USAGE_SENT_FILE,
} from "./usage-counts.ts";

/** How often the counted time is added up and the day written to disk. */
const USAGE_TICK_MS = 60_000;
/**
 * A tick this late means the machine slept, or the process was stopped, for longer than the relay lets a silent uplink
 * live: its relay line dropped. That time is no up time, and it is one sleep gap.
 */
export const SLEEP_GAP_MS = USAGE_TICK_MS + IDLE_TIMEOUT_MS;

/** The relay uplink's states, as `HostUplink.watch` reports them. */
export type UplinkPhase = "connecting" | "answered" | "waiting" | "stopped";

export interface HostUsageOptions {
  readonly stateDir: string;
  readonly now: () => number;
  /** When the telemetry preferences last changed; a day kept from before then may span a time analytics was off. */
  readonly preferencesChangedAt: () => number | undefined;
  /** Tracks a day's `host_usage_day`; only a queued event marks the day as sent. */
  readonly send: (usage: HostUsageSummary) => TrackResult;
  readonly log: (line: string) => void;
}

/**
 * The host's `host_usage_day`: one summary per UTC day, of counts only. Counting starts the moment analytics is on and
 * its counts are deleted, on disk too, the moment it is off. The day is written to the telemetry folder every minute, so
 * a restart goes on counting it; a day ends at UTC midnight while the host runs, or is sent at the next start when it
 * ended while the host was stopped. A day is sent at most once: the last day sent is kept, as `daily_active`'s is.
 */
export class HostUsageDay implements UsageRecorder {
  readonly #options: HostUsageOptions;
  readonly #file: UsageFile;
  readonly #sent: DayMarker;
  /** The day being counted; undefined while analytics is off. */
  #usage: DayUsage | undefined;
  #dayEnd = 0;
  /** When the time was last added up. */
  #last: number;
  #up = false;
  /** The relay line dropped since it was last up: its return is a reconnect. */
  #dropped = false;
  #alive = 0;
  #dirty = false;

  constructor(options: HostUsageOptions) {
    this.#options = options;
    this.#file = new UsageFile(options.stateDir);
    this.#sent = new DayMarker(options.stateDir, USAGE_SENT_FILE);
    this.#last = options.now();
  }

  /** Counts while analytics is `allowed`, and adds up the day every minute until stopped; answers the stop. */
  start(allowed: boolean, timer: StartTimer): () => void {
    this.consent(allowed);
    let cancel: (() => void) | undefined;
    const arm = (): void => {
      cancel = timer(() => {
        this.#tick();
        arm();
      }, USAGE_TICK_MS);
    };
    arm();
    return () => {
      cancel?.();
      this.#tick();
    };
  }

  /**
   * Analytics turned on starts an empty day, or goes on with the day this host kept, sending it first when it has ended.
   * Turned off, the day's counts and their file are deleted.
   */
  consent(allowed: boolean): void {
    this.#guard(() => {
      if (!allowed) {
        this.#usage = undefined;
        this.#dirty = false;
        this.#file.remove();
        return;
      }
      // Still on (another preference changed): the day is written again, so it postdates that change.
      if (this.#usage !== undefined) {
        this.#dirty = true;
        return;
      }
      const now = this.#options.now();
      this.#last = now;
      this.#begin(this.#kept() ?? freshUsage(utcDay(now), this.#alive));
      this.#advance(now);
      this.#save(now);
    });
  }

  count(name: UsageCount): void {
    const usage = this.#today();
    if (usage === undefined) return;
    usage.counts[name] += 1;
    this.#dirty = true;
  }

  agentTerminals(alive: number): void {
    this.#alive = alive;
    const usage = this.#today();
    if (usage === undefined || alive <= usage.agentTerminalsMax) return;
    usage.agentTerminalsMax = alive;
    this.#dirty = true;
  }

  deviceConnected(key: string): void {
    const usage = this.#today();
    if (usage !== undefined && addDevice(usage, key)) this.#dirty = true;
  }

  /** The relay line came up, dropped or stopped: time is up time while it is up, and each return after a drop counts. */
  uplink(phase: UplinkPhase): void {
    const usage = this.#today();
    switch (phase) {
      case "answered":
        if (this.#dropped && usage !== undefined) {
          usage.counts.uplink_reconnects += 1;
          this.#dirty = true;
        }
        this.#up = true;
        this.#dropped = false;
        return;
      case "waiting":
        this.#dropped ||= this.#up;
        this.#up = false;
        return;
      case "stopped":
        this.#up = false;
        this.#dropped = false;
        return;
      case "connecting":
        return;
    }
  }

  /** The day being counted, once the time up to now is added to it; undefined while analytics is off. */
  #today(): DayUsage | undefined {
    if (this.#usage === undefined) return undefined;
    this.#guard(() => this.#advance(this.#options.now()));
    return this.#usage;
  }

  #tick(): void {
    this.#guard(() => {
      if (this.#usage === undefined) return;
      const now = this.#options.now();
      this.#advance(now);
      this.#save(now);
    });
  }

  /**
   * Adds the time since the last call: up time while the relay line was up, or one sleep gap when this call came later
   * than an awake host's ticks can. Once the counted day has ended, it is sent and the next one starts.
   */
  #advance(now: number): void {
    const counted = this.#usage;
    if (counted === undefined) return;
    const gap = now - this.#last > SLEEP_GAP_MS;
    const upSince = gap || !this.#up ? now : this.#last;
    this.#last = now;
    this.#credit(counted, upSince, Math.min(now, this.#dayEnd));
    let usage = counted;
    if (now >= this.#dayEnd) {
      this.#finish(counted);
      usage = this.#begin(freshUsage(utcDay(now), this.#alive));
      this.#credit(usage, Math.max(upSince, now - (now % DAY_MS)), now);
    }
    if (!gap) return;
    usage.counts.sleep_gaps += 1;
    this.#dirty = true;
  }

  #credit(usage: DayUsage, from: number, to: number): void {
    if (to <= from) return;
    usage.uptimeMs += to - from;
    this.#dirty = true;
  }

  #begin(usage: DayUsage): DayUsage {
    this.#usage = usage;
    this.#dayEnd = Date.parse(`${usage.day}T00:00:00Z`) + DAY_MS;
    this.#dirty = true;
    return usage;
  }

  /** Sends an ended day unless it was sent already (a stop between its send and the next day's first write). */
  #finish(usage: DayUsage): void {
    if (this.#sent.last() === usage.day) return;
    if (this.#options.send(summaryOf(usage)).kind === "queued") this.#sent.mark(usage.day);
  }

  /** The day this host kept, unless the preferences changed after it was written: analytics may have been off between. */
  #kept(): DayUsage | undefined {
    const kept = this.#file.read();
    if (kept === undefined) return undefined;
    const changed = this.#options.preferencesChangedAt();
    return changed !== undefined && changed > kept.savedAt ? undefined : kept.usage;
  }

  #save(now: number): void {
    if (!this.#dirty || this.#usage === undefined) return;
    this.#file.write(this.#usage, now);
    this.#dirty = false;
  }

  #guard(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.#options.log(`telemetry: host usage day: ${String(error)}`);
    }
  }
}
