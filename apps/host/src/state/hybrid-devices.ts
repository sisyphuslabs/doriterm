import { base64urlEncode } from "@doriface/crypto";
import { join } from "node:path";
import { ensureStateDir, fileStamp, isRecord, readJson, writePrivateJson } from "./files.ts";
import { withStateLock } from "./lock.ts";

const FILE = "hybrid-devices.json";

/**
 * The keys that have completed a hybrid session with this host (contract v1.14), in `hybrid-devices.json` (0600): an
 * X25519 kind from one of them is refused from then on, so wiping a device's own memory of the host cannot downgrade it.
 */
export class HybridDevices {
  readonly #dir: string;
  readonly #path: string;
  #known: { readonly stamp: string; readonly keys: ReadonlySet<string> } | undefined;

  constructor(stateDir: string) {
    this.#dir = ensureStateDir(stateDir);
    this.#path = join(this.#dir, FILE);
  }

  has(remoteStatic: Uint8Array): boolean {
    return this.#keys().has(base64urlEncode(remoteStatic));
  }

  size(): number {
    return this.#keys().size;
  }

  add(remoteStatic: Uint8Array): void {
    const key = base64urlEncode(remoteStatic);
    if (this.#keys().has(key)) return;
    withStateLock(this.#dir, () => {
      const keys = this.#read();
      if (!keys.includes(key)) writePrivateJson(this.#path, { version: 1, keys: [...keys, key] });
    });
  }

  clear(): void {
    withStateLock(this.#dir, () => {
      if (this.#read().length > 0) writePrivateJson(this.#path, { version: 1, keys: [] });
    });
    this.#known = undefined;
  }

  /** Re-read only when the file changed on disk, at the cost of one stat per check. */
  #keys(): ReadonlySet<string> {
    const stamp = fileStamp(this.#path);
    if (stamp !== undefined && this.#known?.stamp === stamp) return this.#known.keys;
    const keys = new Set(this.#read());
    this.#known = stamp === undefined ? undefined : { stamp, keys };
    return keys;
  }

  #read(): readonly string[] {
    const value = readJson(this.#path);
    if (value === undefined) return [];
    const keys = isRecord(value) && value["version"] === 1 ? value["keys"] : undefined;
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) {
      throw new Error(`${FILE}: unsupported format`);
    }
    return keys;
  }
}
