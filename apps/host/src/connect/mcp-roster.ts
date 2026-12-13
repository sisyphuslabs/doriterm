import {
  base64urlDecode,
  base64urlEncode,
  ed25519FromSecret,
  generateEd25519,
  hostIdOf,
  type KeyPair,
} from "@doriface/crypto";
import { door, MAX_RECORDS, meshIdOf, parseRecord, signCard, type Signed, viewOf } from "@doriface/mesh";
import { byDeadline, cardBodyFor, JOINER_EXPECTS, MeshLines } from "@doriface/mesh/join";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { AuthorizeIndex, indexOf } from "../mesh/authorize-index.ts";
import { resolveRelayTraffic } from "../relay/traffic.ts";
import { createPrivateJson, fileStamp, isRecord, readJson, stringField, writePrivateJson } from "../state/files.ts";
import { type KnownHost, KnownHosts, loadDeviceKey } from "../state/known-hosts.ts";
import { withStateLock } from "../state/lock.ts";
import { signedList } from "../state/mesh-file.ts";
import { refuseIfShared } from "../state/private-state-refused.ts";
import { dialKnown } from "./dial.ts";

const FILE = "mcp-roster.json";
interface Identity {
  readonly sign: KeyPair;
  readonly device: KeyPair;
}
export interface Destination extends KnownHost {
  readonly name: string;
}

function identity(dir: string, enroll: boolean): Identity {
  const path = join(dir, "mcp-sign.json");
  const device = loadDeviceKey(dir);
  if (enroll && readJson(path) === undefined) {
    const sign = generateEd25519();
    if (createPrivateJson(path, { secret: base64urlEncode(sign.secretKey) })) return { sign, device };
  }
  const saved = readJson(path);
  if (!isRecord(saved)) throw new Error("missing MCP client signing key");
  refuseIfShared(path, "pair a new client with a separate state directory");
  return { sign: ed25519FromSecret(base64urlDecode(stringField(saved, "secret", "mcp-sign.json"))), device };
}

function merge(held: readonly Signed[], incoming: readonly Signed[]): Signed[] {
  const records = [...held];
  for (const record of incoming) {
    const verdict = door(record, records);
    if (verdict.ok) records.push(record);
    else if (verdict.reason !== "already stored") throw new Error("invalid MCP roster record");
  }
  return records;
}

/** Use the host's current-key and contested-key rules for both sides of a roster exchange. */
export function checkedRoster(
  records: readonly Signed[],
  mesh: string,
  keys: Identity,
  source: KnownHost,
): Destination[] {
  const checked = merge([], records);
  const found = checked.filter((record) => parseRecord(record)?.type === "found");
  if (found.length !== 1 || !found[0] || meshIdOf(found[0]) !== mesh) throw new Error("wrong MCP mesh");
  const data = indexOf(checked, viewOf(checked), 1);
  const index = new AuthorizeIndex(data);
  const self = index.client(base64urlEncode(keys.device.publicKey));
  if (self?.signPub !== base64urlEncode(keys.sign.publicKey))
    throw new Error("MCP client is not a current mesh member");
  if (index.member(base64urlEncode(source.hostKey))?.hostId !== source.hostId)
    throw new Error("untrusted MCP roster source");
  return data.members
    .filter((m) => index.member(m.noisePub)?.signPub === m.signPub)
    .map((m) => ({ hostId: m.hostId, hostKey: base64urlDecode(m.noisePub), name: m.name, relayUrl: source.relayUrl }));
}

function savedRoster(dir: string) {
  const saved = readJson(join(dir, FILE));
  if (saved === undefined) return undefined;
  if (!isRecord(saved) || saved["version"] !== 1) throw new Error("invalid MCP roster");
  const mesh = stringField(saved, "mesh", FILE);
  const records = signedList(saved["records"], FILE);
  const source = {
    hostId: stringField(saved, "source", FILE),
    hostKey: base64urlDecode(stringField(saved, "key", FILE)),
    relayUrl: stringField(saved, "relayUrl", FILE),
  };
  const machines = checkedRoster(records, mesh, identity(dir, false), source);
  return { mesh, records, machines };
}

/** A successful mcp join atomically replaces the file. Recheck signatures only when it changes. */
export function mcpMachines(dir: string) {
  const path = join(dir, FILE);
  let stamp = fileStamp(path);
  const held = savedRoster(dir);
  if (!held) return undefined;
  return {
    machines: held.machines,
    refresh(update: (machines: readonly Destination[]) => void) {
      const next = fileStamp(path);
      if (next === stamp) return;
      const roster = savedRoster(dir);
      if (!roster || roster.mesh !== held.mesh) throw new Error("MCP membership was cleared or replaced");
      stamp = next;
      update(roster.machines);
    },
  };
}

async function receive(lines: MeshLines, source: KnownHost, keys: Identity, mesh: string | undefined) {
  const offer = await lines.next();
  if (
    offer.t !== "offer" ||
    hostIdOf(base64urlDecode(offer.inviter)) !== source.hostId ||
    (mesh !== undefined && mesh !== offer.mesh)
  )
    throw new Error("unexpected MCP roster offer");
  const { sign, device } = keys;
  const hcId = createHash("sha256").update("doriface-client/1").update(sign.publicKey).digest("hex").slice(0, 32);
  const body = cardBodyFor(
    { hostId: hostIdOf(sign.publicKey), sign, noisePub: device.publicKey },
    { name: "mcp", hcId, devicePub: base64urlEncode(device.publicKey) },
    { ...offer, kind: "client" },
  );
  lines.expect("records", "done", "refused");
  lines.send({ t: "card", ...signCard(body, sign.secretKey) });
  const records: Signed[] = [];
  const next = async (): Promise<{ records: Signed[]; mesh: string }> => {
    const line = await lines.next();
    if (line.t === "done") return line.mesh === offer.mesh ? { records, mesh: offer.mesh } : next();
    if (line.t !== "records") throw new Error("MCP roster refused or incomplete");
    if (records.length + line.records.length > MAX_RECORDS) throw new Error("MCP roster exceeds record limit");
    records.push(...line.records);
    return next();
  };
  return next();
}

async function openRoster(dir: string, source: KnownHost, device: KeyPair): Promise<MeshLines> {
  const traffic = resolveRelayTraffic({ cli: undefined, env: process.env, stateDir: dir });
  const { secure } = await dialKnown(
    source,
    { stateDir: dir, device, relayUrl: undefined, traffic },
    "roster",
    AbortSignal.timeout(15000),
  );
  return new MeshLines(secure, JOINER_EXPECTS);
}

/** Initial admission uses a paired key. Later refreshes can come from any authenticated machine. */
export async function joinMcp(dir: string, hostId: string, open = openRoster): Promise<readonly Destination[]> {
  const held = savedRoster(dir);
  const source = held === undefined ? new KnownHosts(dir).get(hostId) : held.machines.find((m) => m.hostId === hostId);
  if (!source) throw new Error("this device has not paired with that host or it is outside the enrolled mesh");
  const keys = identity(dir, true);
  const lines = await open(dir, source, keys.device);
  try {
    const bundle = await byDeadline(
      receive(lines, source, keys, held?.mesh),
      Date.now() + 30000,
      "MCP roster timed out",
    );
    return withStateLock(dir, () => {
      const latest = savedRoster(dir);
      if (latest && latest.mesh !== bundle.mesh) throw new Error("another MCP mesh is already enrolled");
      const records = merge(latest?.records ?? [], bundle.records);
      const machines = checkedRoster(records, bundle.mesh, keys, source);
      writePrivateJson(join(dir, FILE), {
        version: 1,
        mesh: bundle.mesh,
        source: source.hostId,
        key: base64urlEncode(source.hostKey),
        relayUrl: source.relayUrl,
        records,
      });
      return machines;
    });
  } finally {
    lines.close(1000, "roster complete");
  }
}
