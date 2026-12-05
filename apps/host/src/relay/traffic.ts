import { parseTrafficClass, TRAFFIC_CLASSES, type TrafficClass } from "@doriface/relay-client";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Optional traffic classification for tests, CI, and opt-in internal machines (#3463). */
export const RELAY_TRAFFIC_ENV = "DORIFACE_RELAY_TRAFFIC";
/** Opt-in file inside `stateDir` (`test` or `internal`, trimmed); normal hosts have no file. */
export const RELAY_TRAFFIC_FILE = "relay-traffic";

export function parseRelayTrafficFlag(value: string, source: string): TrafficClass {
  const parsed = parseTrafficClass(value.trim());
  if (parsed === undefined) {
    throw new Error(`${source} wants one of ${TRAFFIC_CLASSES.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

export function readRelayTrafficFile(stateDir: string): TrafficClass | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(stateDir, RELAY_TRAFFIC_FILE), "utf8");
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  return parseRelayTrafficFlag(trimmed, join(stateDir, RELAY_TRAFFIC_FILE));
}

export function resolveRelayTraffic(options: {
  readonly cli?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly stateDir?: string | undefined;
}): TrafficClass | undefined {
  if (options.cli !== undefined) return parseRelayTrafficFlag(options.cli, "--relay-traffic");
  const fromEnv = options.env?.[RELAY_TRAFFIC_ENV];
  if (fromEnv !== undefined && fromEnv !== "") return parseRelayTrafficFlag(fromEnv, RELAY_TRAFFIC_ENV);
  if (options.stateDir !== undefined) return readRelayTrafficFile(options.stateDir);
  return undefined;
}
