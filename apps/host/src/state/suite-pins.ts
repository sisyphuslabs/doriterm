import {
  base64urlDecode,
  base64urlEncode,
  type ClientSuite,
  dialWithSuite,
  pinAfter,
  type SecureSession,
} from "@doriface/crypto";
import { join } from "node:path";
import { ensureStateDir, isRecord, readJson, writePrivateJson } from "./files.ts";
import { withStateLock } from "./lock.ts";

const FILE = "suite-pins.json";

/**
 * The suite records this machine pinned for the hosts it dials (contract v1.14 "Choosing a kind"), in `suite-pins.json`
 * (0600), by hostId. A pinned host is only ever dialed with a hybrid kind; only its signed rollback unpins it.
 */
export class SuitePins {
  readonly #dir: string;
  readonly #path: string;
  readonly #now: () => number;

  constructor(stateDir: string, options: { readonly now?: () => number } = {}) {
    this.#dir = ensureStateDir(stateDir);
    this.#path = join(this.#dir, FILE);
    this.#now = options.now ?? Date.now;
  }

  get(hostId: string): Uint8Array | undefined {
    const pinned = this.#read()[hostId];
    return pinned === undefined ? undefined : base64urlDecode(pinned);
  }

  /**
   * Dials `hostId` with what its pin calls for (a 4414 retried once, as `dialWithSuite` does), then keeps the record the
   * session's message 2 carried (`recordOf` finds it in what the dial returned), when it verifies.
   */
  async dial<T>(
    hostId: string,
    attempt: (suite: ClientSuite) => Promise<T>,
    recordOf: (dialed: T) => Pick<SecureSession, "suiteRecord">,
  ): Promise<T> {
    const dialed = await dialWithSuite(this.get(hostId), hostId, this.#now(), attempt);
    this.#remember(hostId, recordOf(dialed).suiteRecord);
    return dialed;
  }

  #remember(hostId: string, received: Uint8Array | undefined): void {
    if (received === undefined) return;
    withStateLock(this.#dir, () => {
      const pins = this.#read();
      const pinned = pins[hostId];
      const next = pinAfter(pinned === undefined ? undefined : base64urlDecode(pinned), received, hostId);
      if (!next.changed) return;
      const { [hostId]: _dropped, ...others } = pins;
      const kept = next.record === undefined ? others : { ...others, [hostId]: base64urlEncode(next.record) };
      writePrivateJson(this.#path, { version: 1, pins: kept });
    });
  }

  #read(): Readonly<Record<string, string>> {
    const value = readJson(this.#path);
    if (value === undefined) return {};
    const pins = isRecord(value) && value["version"] === 1 ? value["pins"] : undefined;
    if (!isRecord(pins) || !Object.values(pins).every((pin) => typeof pin === "string")) {
      throw new Error(`${FILE}: unsupported format`);
    }
    return Object.fromEntries(Object.entries(pins).map(([hostId, pin]) => [hostId, String(pin)]));
  }
}
