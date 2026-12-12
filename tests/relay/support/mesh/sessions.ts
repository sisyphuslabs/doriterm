import type { MeshHost } from "./mesh-host.ts";

export interface RelaySessions {
  readonly devices: number;
  readonly peers: number;
  readonly other: number;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The relay sessions active on the host's uplink by class, from its `mesh status --json` (#3488); undefined if absent. */
export async function relaySessionsOf(host: MeshHost): Promise<RelaySessions | undefined> {
  const run = await host.cli("mesh", "status", "--json");
  if (run.exit !== 0) throw new Error(`mesh status --json on ${host.name} failed: ${run.stderr}${run.stdout}`);
  const parsed: unknown = JSON.parse(run.stdout);
  const sessions = isRecord(parsed) ? parsed["sessions"] : undefined;
  if (!isRecord(sessions)) return undefined;
  const { devices, peers, other } = sessions;
  return isCount(devices) && isCount(peers) && isCount(other) ? { devices, peers, other } : undefined;
}

export const activeOf = (sessions: RelaySessions | undefined): number =>
  sessions === undefined ? 0 : sessions.devices + sessions.peers + sessions.other;
