import { TELEMETRY_SUBDIR } from "@doriface/telemetry/node";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord } from "../state/files.ts";

/** The day being counted, kept until its `host_usage_day` is sent. */
export const USAGE_COUNTS_FILE = "host-usage-counts.json";
/** The last day whose `host_usage_day` was sent. */
export const USAGE_SENT_FILE = "host-usage-day.json";

/** The day's plain counts, each sent as `omo.<name>_count`. */
export const USAGE_COUNTS = [
  "terminals_started",
  "notices_sent",
  "notices_failed",
  "agent_tool_sessions",
  "agent_tool_calls",
  "mesh_runs",
  "uplink_reconnects",
  "sleep_gaps",
] as const;
export type UsageCount = (typeof USAGE_COUNTS)[number];

/** What the host's parts count toward the day. Each is a count: never which terminal, agent, device or command. */
export interface UsageRecorder {
  count(name: UsageCount): void;
  /** How many of this machine's terminals run an agent now. */
  agentTerminals(alive: number): void;
  /** A person's device (by its key) opened a session; each device counts once a day. */
  deviceConnected(key: string): void;
}

export const NO_USAGE: UsageRecorder = { count: () => {}, agentTerminals: () => {}, deviceConnected: () => {} };

/** One UTC day's usage as it is counted. */
export interface DayUsage {
  readonly day: string;
  readonly counts: Record<UsageCount, number>;
  uptimeMs: number;
  agentTerminalsMax: number;
  /** Each device that connected, as a hash of its key: the count needs only to tell them apart. */
  readonly devices: Set<string>;
}

/** What `host_usage_day` reports of a day. */
export interface HostUsageSummary {
  readonly day: string;
  readonly uptimeMinutes: number;
  readonly agentTerminalsMax: number;
  readonly devicesConnected: number;
  readonly counts: Readonly<Record<UsageCount, number>>;
}

/** The schema bounds the distinct devices a day reports; past it the day's set stops growing. */
const MAX_DEVICES = 1000;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

const zeroCounts = (): Record<UsageCount, number> => ({
  terminals_started: 0,
  notices_sent: 0,
  notices_failed: 0,
  agent_tool_sessions: 0,
  agent_tool_calls: 0,
  mesh_runs: 0,
  uplink_reconnects: 0,
  sleep_gaps: 0,
});

/** A day with nothing counted yet; the agents running as it starts are its first maximum. */
export const freshUsage = (day: string, agentTerminals: number): DayUsage => ({
  day,
  counts: zeroCounts(),
  uptimeMs: 0,
  agentTerminalsMax: agentTerminals,
  devices: new Set(),
});

/** Adds a device to the day; false when it was counted already (or the day holds as many as it reports). */
export function addDevice(usage: DayUsage, key: string): boolean {
  const hash = createHash("sha256").update(key).digest("hex");
  if (usage.devices.has(hash) || usage.devices.size >= MAX_DEVICES) return false;
  usage.devices.add(hash);
  return true;
}

export const summaryOf = (usage: DayUsage): HostUsageSummary => ({
  day: usage.day,
  uptimeMinutes: Math.floor(usage.uptimeMs / 60_000),
  agentTerminalsMax: usage.agentTerminalsMax,
  devicesConnected: usage.devices.size,
  counts: usage.counts,
});

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The kept day, when `value` is one as {@link UsageFile.write} writes it. */
function parseKept(value: unknown): { readonly usage: DayUsage; readonly savedAt: number } | undefined {
  if (!isRecord(value) || value["v"] !== 1) return undefined;
  const { day, counts, uptimeMs, agentTerminalsMax, devices, savedAt } = value;
  if (typeof day !== "string" || !DAY.test(day) || !isRecord(counts) || !Array.isArray(devices)) return undefined;
  if (!isCount(uptimeMs) || !isCount(agentTerminalsMax) || !isCount(savedAt)) return undefined;
  const hashes = devices.filter((device): device is string => typeof device === "string");
  const parsed = zeroCounts();
  for (const name of USAGE_COUNTS) {
    const count = counts[name];
    if (!isCount(count)) return undefined;
    parsed[name] = count;
  }
  return { usage: { day, counts: parsed, uptimeMs, agentTerminalsMax, devices: new Set(hashes) }, savedAt };
}

/**
 * The counted day on disk, in the telemetry folder beside the install id and preferences and written as that folder's
 * files are. A file that does not parse names no day, and is written over by the next one.
 */
export class UsageFile {
  readonly #file: string;

  constructor(stateDir: string) {
    this.#file = join(stateDir, TELEMETRY_SUBDIR, USAGE_COUNTS_FILE);
  }

  read(): { readonly usage: DayUsage; readonly savedAt: number } | undefined {
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(this.#file, "utf8"));
    } catch {
      return undefined;
    }
    return parseKept(saved);
  }

  write(usage: DayUsage, savedAt: number): void {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    const { day, counts, uptimeMs, agentTerminalsMax } = usage;
    const kept = { v: 1, day, counts, uptimeMs, agentTerminalsMax, devices: [...usage.devices], savedAt };
    writeFileSync(this.#file, JSON.stringify(kept), { mode: 0o600 });
  }

  remove(): void {
    rmSync(this.#file, { force: true });
  }
}
