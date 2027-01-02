import { base64urlDecode, base64urlEncode, fingerprintOf } from "@doriface/crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { NOTICE_MS } from "./join-log.ts";
import type { UnaskedPass } from "./first-device.ts";
import {
  ensureStateDir,
  fileStamp,
  HOST_KEYS_FILE,
  isRecord,
  readJson,
  stringField,
  writePrivateJson,
} from "./files.ts";
import { withStateLock } from "./lock.ts";
import { type Scope, scopesOf } from "./scopes.ts";

const FILE = "devices.json";
export const DEVICES_FILE = FILE;
/** Whether an app ever used this host. An app that is not in the records, or no more, still counts. */
export const APP_FILE = "app-uses-host.json";
/** What a host without the file answers: nobody is paired. */
const NONE_PAIRED: { readonly keys: ReadonlySet<string>; readonly mcp: ReadonlySet<string> } = {
  keys: new Set(),
  mcp: new Set(),
};

export interface PairedDevice {
  /** base64url of the device's X25519 static public key. */
  readonly clientStaticPub: string;
  readonly name: string;
  /** ISO 8601. */
  readonly pairedAt: string;
  /** Set for a device paired for MCP: what its sessions may do. It opens no other stream. */
  readonly mcp?: readonly Scope[] | undefined;
}

/** One pairing as it was: neither a disconnect nor a later pairing of the same device changes or removes it. */
export interface Pairing {
  /** Names this one pairing, so a client that put its notice away still shows the next one of the same device. */
  readonly id: string;
  readonly kind: "device" | "agent";
  readonly name: string;
  readonly fingerprint: string;
  readonly pairedAt: string;
  /** Nobody was asked, as a script connected the first device of this host: it stands for as long as the device is paired. */
  readonly unasked?: true | undefined;
  /** Its device was disconnected here, so a pairing without this whose device is gone tells of a damaged list. */
  readonly ended?: true | undefined;
}

const fullFingerprintOf = (device: PairedDevice): string =>
  fingerprintOf(base64urlDecode(device.clientStaticPub)).replaceAll(" ", "");

/** A short handle for a device: the first two groups of its key's fingerprint, e.g. `3FA94C0E`. */
export const deviceIdOf = (device: PairedDevice): string => fullFingerprintOf(device).slice(0, 8);

/**
 * The paired-devices file (0600 JSON). Every read goes to disk, so a `doriface-host devices revoke` run by another
 * process takes effect on the next handshake.
 */
export class DeviceStore {
  readonly #dir: string;
  readonly #path: string;
  readonly #lockTimeoutMs: number | undefined;
  /** Hears each pairing, after it is on disk. */
  readonly #heard: ((pairing: Pairing) => void) | undefined;
  #paired:
    { readonly stamp: string; readonly keys: ReadonlySet<string>; readonly mcp: ReadonlySet<string> } | undefined;

  constructor(
    stateDir: string,
    options: { readonly lockTimeoutMs?: number; readonly paired?: (pairing: Pairing) => void } = {},
  ) {
    this.#dir = ensureStateDir(stateDir);
    this.#path = join(this.#dir, FILE);
    this.#lockTimeoutMs = options.lockTimeoutMs;
    this.#heard = options.paired;
  }

  /** Notes that an app uses this host, before the app can do anything here. A note that cannot be written throws. */
  noteApp(): void {
    writePrivateJson(join(this.#dir, APP_FILE), { version: 1, used: true });
  }

  /**
   * Whether an app ever used this host; undefined when that is not certain: the note cannot be read, or is not there though
   * this host has run, as after an update from a version that wrote none.
   */
  appUses(): boolean | undefined {
    try {
      const note = readJson(join(this.#dir, APP_FILE));
      if (note === undefined) return existsSync(join(this.#dir, HOST_KEYS_FILE)) ? undefined : false;
      const used: unknown = Reflect.get(Object(note), "used");
      return typeof used === "boolean" ? used : undefined;
    } catch {
      return undefined;
    }
  }

  list(): readonly PairedDevice[] {
    const value = readJson(this.#path);
    if (value === undefined) return [];
    if (!isRecord(value) || value["version"] !== 1 || !Array.isArray(value["devices"])) {
      throw new Error(`${FILE}: unsupported format`);
    }
    const mcp = value["mcp"] ?? [];
    if (!Array.isArray(mcp)) throw new Error(`${FILE}: unsupported format`);
    return [
      ...value["devices"].map((entry: unknown) => deviceIn(entry)),
      ...mcp.map((entry: unknown) => deviceIn(entry, scopesOf(Reflect.get(Object(entry), "scopes")))),
    ];
  }

  /**
   * The paired keys, for a check on every request: re-read only when devices.json changed on disk, so a revoke written by
   * another process (`doriface-host devices revoke`) is seen by the next check, at the cost of one stat. `mcp` holds the
   * keys among them that open MCP only.
   */
  pairedKeys(): { readonly keys: ReadonlySet<string>; readonly mcp: ReadonlySet<string> } {
    const stamp = fileStamp(this.#path);
    if (stamp === undefined) {
      this.#paired = undefined;
      return NONE_PAIRED;
    }
    if (this.#paired?.stamp === stamp) return this.#paired;
    const devices = this.list();
    const paired = { keys: keysOf(devices), mcp: keysOf(devices.filter((device) => device.mcp !== undefined)) };
    this.#paired = { stamp, ...paired };
    return paired;
  }

  /**
   * The pairings that stand at `now`, oldest first: those of the last 7 days, and one that nobody was asked about for as long
   * as its device is paired. Damaged entries are left out.
   */
  recent(now: Date, paired: readonly PairedDevice[] = this.list()): readonly Pairing[] {
    const value = readJson(this.#path);
    const recent: readonly unknown[] = isRecord(value) && Array.isArray(value["recent"]) ? value["recent"] : [];
    const still = new Set(paired.map((device) => fingerprintOf(base64urlDecode(device.clientStaticPub))));
    return recent
      .filter(isPairing)
      .filter(
        (entry) =>
          now.getTime() < Date.parse(entry.pairedAt) + NOTICE_MS ||
          (entry.unasked === true && still.has(entry.fingerprint)),
      );
  }

  /** What a device paired for MCP may do; undefined for every other key. */
  scopes(clientStaticPub: string): readonly Scope[] | undefined {
    return this.list().find((device) => device.clientStaticPub === clientStaticPub)?.mcp;
  }

  has(clientStaticPub: Uint8Array): boolean {
    const key = base64urlEncode(clientStaticPub);
    return this.list().some((device) => device.clientStaticPub === key);
  }

  /**
   * How many devices are paired; undefined when that is not certain: the list is not there though this host has run, or it
   * tells of a pairing whose device it does not hold. A list that cannot be read throws.
   */
  count(): number | undefined {
    const value = readJson(this.#path);
    if (value === undefined) return existsSync(join(this.#dir, HOST_KEYS_FILE)) ? undefined : 0;
    const paired = this.list().length;
    if (paired > 0) return paired;
    const told: unknown = Reflect.get(Object(value), "recent") ?? [];
    return Array.isArray(told) && told.every((entry) => isPairing(entry) && entry.ended === true) ? 0 : undefined;
  }

  /** Records a newly paired device, replacing an earlier entry for the same key, and the pairing in the same write. */
  add(clientStaticPub: Uint8Array, name: string, now = new Date(), mcp?: readonly Scope[]): PairedDevice {
    return this.#locked(() => this.#store(clientStaticPub, name, now, mcp));
  }

  /**
   * As {@link add}, for a device nobody was asked about: `decide` is asked in the same hold of the state lock that stores
   * it, so of two at once one is the first. Undefined, and nothing stored, without a pass or while another process writes.
   */
  addUnasked(
    clientStaticPub: Uint8Array,
    name: string,
    decide: () => UnaskedPass | undefined,
    mcp?: readonly Scope[],
  ): PairedDevice | undefined {
    let failed: { readonly error: unknown } | undefined;
    const stored = this.whileFree(() => {
      const pass = decide();
      if (pass === undefined) return undefined;
      try {
        return this.#store(clientStaticPub, name, new Date(), mcp, pass);
      } catch (error) {
        failed = { error };
        return undefined;
      }
    });
    if (failed !== undefined) throw failed.error;
    return stored;
  }

  /** Runs `fn` holding the state lock; undefined when another process holds it now, whose write nobody has read yet. */
  whileFree<T>(fn: () => T): T | undefined {
    try {
      return withStateLock(this.#dir, fn, 0);
    } catch {
      return undefined;
    }
  }

  /** The caller holds the state lock. */
  #store(
    clientStaticPub: Uint8Array,
    name: string,
    now: Date,
    mcp: readonly Scope[] | undefined,
    pass?: UnaskedPass,
  ): PairedDevice {
    const known = { clientStaticPub: base64urlEncode(clientStaticPub), name, pairedAt: now.toISOString() };
    const device = mcp === undefined ? known : { ...known, mcp };
    const others = this.list().filter((entry) => entry.clientStaticPub !== device.clientStaticPub);
    const paired: Pairing = {
      id: crypto.randomUUID(),
      kind: mcp === undefined ? "device" : "agent",
      name,
      fingerprint: fingerprintOf(clientStaticPub),
      pairedAt: device.pairedAt,
      ...(pass === undefined ? {} : { unasked: true }),
    };
    this.#save([...others, device], { paired });
    this.#heard?.(paired);
    return device;
  }

  /**
   * Removes the device whose short id, full fingerprint or base64url key is `handle`; returns what was removed. A short
   * id shared by several devices is refused rather than revoking all of them.
   */
  revoke(handle: string): readonly PairedDevice[] {
    const id = handle.replaceAll(" ", "").toUpperCase();
    return this.#locked(() => {
      const devices = this.list();
      const removed = devices.filter(
        (device) => device.clientStaticPub === handle || fullFingerprintOf(device) === id || deviceIdOf(device) === id,
      );
      if (removed.length > 1) {
        throw new Error(`${handle} matches ${removed.length} devices; revoke one by its full fingerprint`);
      }
      if (removed.length > 0)
        this.#save(
          devices.filter((device) => !removed.includes(device)),
          { ended: removed },
        );
      return removed;
    });
  }

  /** Removes every device whose key is in `keys`; the caller holds the state lock. Returns what was removed. */
  removeKeysHeld(keys: ReadonlySet<string>): readonly PairedDevice[] {
    const devices = this.list();
    const removed = devices.filter((device) => keys.has(device.clientStaticPub));
    if (removed.length > 0)
      this.#save(
        devices.filter((device) => !keys.has(device.clientStaticPub)),
        { ended: removed },
      );
    return removed;
  }

  #locked<T>(fn: () => T): T {
    return withStateLock(this.#dir, fn, this.#lockTimeoutMs);
  }

  /** MCP devices have a list of their own: a host from before it reads no such device, and so serves it nothing. */
  #save(
    all: readonly PairedDevice[],
    { paired, ended = [] }: { readonly paired?: Pairing; readonly ended?: readonly PairedDevice[] },
  ): void {
    const gone = new Set(ended.map((device) => fingerprintOf(base64urlDecode(device.clientStaticPub))));
    const recent = [
      ...this.recent(new Date(), all).map((entry) => (gone.has(entry.fingerprint) ? endedPairing(entry) : entry)),
      ...(paired === undefined ? [] : [paired]),
    ];
    const devices = all.filter((device) => device.mcp === undefined);
    const mcp = all.flatMap(({ mcp: scopes, ...device }) => (scopes === undefined ? [] : [{ ...device, scopes }]));
    writePrivateJson(this.#path, {
      version: 1,
      devices,
      ...(mcp.length === 0 ? {} : { mcp }),
      ...(recent.length === 0 ? {} : { recent }),
    });
  }
}

const endedPairing = (pairing: Pairing): Pairing => ({ ...pairing, ended: true });

const isPairing = (value: unknown): value is Pairing =>
  isRecord(value) &&
  (value["kind"] === "device" || value["kind"] === "agent") &&
  ["id", "name", "fingerprint", "pairedAt"].every((key) => typeof value[key] === "string") &&
  !Number.isNaN(Date.parse(String(value["pairedAt"])));

const keysOf = (devices: readonly PairedDevice[]): ReadonlySet<string> =>
  new Set(devices.map((device) => device.clientStaticPub));

function deviceIn(entry: unknown, mcp?: readonly Scope[]): PairedDevice {
  if (!isRecord(entry)) throw new Error(`${FILE}: a device entry is not an object`);
  return {
    clientStaticPub: stringField(entry, "clientStaticPub", FILE),
    name: stringField(entry, "name", FILE),
    pairedAt: stringField(entry, "pairedAt", FILE),
    ...(mcp === undefined ? {} : { mcp }),
  };
}
