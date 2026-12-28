import { hashOf, viewOf } from "@doriface/mesh";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { hostIdOfKey } from "../mesh/status.ts";
import { noticeLine } from "../mesh/status-text.ts";
import { DeviceStore, type Pairing } from "../state/devices.ts";
import { HOST_KEYS_FILE } from "../state/files.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { NOTICE_MS } from "../state/join-log.ts";
import { MeshStore } from "../state/mesh.ts";
import { type SystemLog, systemLogOf } from "../system-log/system-log.ts";
import { printable } from "./devices.ts";

const spaced = (at: string): string => `${at.slice(0, 16).replace("T", " ")} UTC`;

/**
 * Who came in within the days this host tells of, by the system's own log, and is in neither of this host's records. The
 * records may lose an entry in no other way than by a fault or a hand, so each one is worth the owner's eye.
 */
async function missingHere(
  stateDir: string,
  store: MeshStore,
  system: SystemLog,
  now: Date,
): Promise<readonly string[]> {
  if (!existsSync(join(stateDir, HOST_KEYS_FILE))) return [];
  const since = new Date(now.getTime() - NOTICE_MS);
  const read = await system.read(loadHostIdentity(stateDir).hostId, since);
  if ("unavailable" in read)
    return [`this system's own log cannot be read here, so only this host's record is shown: ${read.unavailable}`];
  const devices = new DeviceStore(stateDir);
  const told = new Set([
    ...store.joinLog.standing(now).map(({ seenAt, fingerprint }) => `${seenAt} ${fingerprint}`),
    ...recentPairings(devices, now).map(({ pairedAt, fingerprint }) => `${pairedAt} ${fingerprint}`),
  ]);
  return read.marks
    .filter(({ at, fingerprint }) => Date.parse(at) > since.getTime() && !told.has(`${at} ${fingerprint}`))
    .map(
      ({ at, name, fingerprint }) =>
        `possible tampering: "${name}" is in the system log but missing from this host's record, fingerprint ${fingerprint}, ${spaced(at)}`,
    );
}

/** The pairings the list of devices tells of; none from one that cannot be read, whose every entry is then missing. */
function recentPairings(devices: DeviceStore, now: Date): readonly Pairing[] {
  try {
    return devices.recent(now);
  } catch {
    return [];
  }
}

/**
 * `mesh joins`: every join this host's record tells of, oldest first, read from the state folder with or without a host, then
 * what the system's own log has beside it. That log keeps an entry only for as long as its own settings say.
 */
export async function listJoins(
  stateDir: string,
  out: (text: string) => void,
  system: SystemLog | undefined = systemLogOf(),
): Promise<number> {
  const store = new MeshStore(stateDir, { log: () => undefined });
  const missing = system === undefined ? [] : await missingHere(stateDir, store, system, new Date());
  const code = recordedJoins(store, out);
  for (const line of missing) out(`${printable(line)}\n`);
  return missing.some((line) => line.startsWith("possible tampering")) ? 1 : code;
}

function recordedJoins(store: MeshStore, out: (text: string) => void): number {
  const say = (line: string): void => out(`${printable(line)}\n`);
  const file = store.read();
  if (file === undefined) {
    say(store.unreadable() ?? "this host is in no mesh");
    return 1;
  }
  const names = new Map([...viewOf(file.records).name].map(([key, name]) => [hostIdOfKey(key), name]));
  const { notices, problem } = store.joinsAt(new Date(), file, new Set(file.records.map(hashOf)));
  if (problem !== undefined)
    say(
      problem === "damaged"
        ? "joins may be missing here: this host's record of new members was damaged"
        : "this host cannot read its record of new members",
    );
  for (const notice of notices) say(noticeLine(notice, (hostId) => names.get(hostId) ?? hostId));
  if (notices.length === 0 && problem === undefined) say("nobody joined in the last 7 days");
  return problem === undefined ? 0 : 1;
}
