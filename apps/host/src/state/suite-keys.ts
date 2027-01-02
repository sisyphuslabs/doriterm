import { messageOf } from "@doriface/protocol";
import {
  base64urlDecode,
  base64urlEncode,
  encodeSuiteRecord,
  type HostIdentity,
  type HostSuite,
  kemKeygen,
} from "@doriface/crypto";
import { join } from "node:path";
import { ensureStateDir, fileStamp, isRecord, readJson, writePrivateJson } from "./files.ts";
import { withStateLock } from "./lock.ts";
import { refuseIfShared } from "./private-state-refused.ts";

const FILE = "suite-keys.json";
const DAY = 86_400_000;
/** A record names its key for 35 days (the contract's longest); the key rotates after 30, so a fresh record is always out. */
export const RECORD_LIFETIME_MS = 35 * DAY;
export const KEM_ROTATE_MS = 30 * DAY;
/** How long the key before a rotation still opens dials made under it. */
export const KEM_GRACE_MS = 7 * DAY;
const SEED_BYTES = 64;

interface Stored {
  readonly seq: number;
  readonly hybrid: boolean;
  readonly requireHybrid: boolean;
  /** The current key's seed (ML-KEM-768 d || z): the key pair is derived from it, so only the seed is kept. */
  readonly current: { readonly seed: string; readonly createdAt: number };
  readonly previous?: { readonly seed: string; readonly until: number } | undefined;
}

export interface SuiteKeyOptions {
  readonly requireHybrid?: boolean | undefined;
  readonly rollbackPq?: boolean | undefined;
  readonly now?: (() => number) | undefined;
  /** For tests: where new seeds come from. */
  readonly seed?: (() => Uint8Array) | undefined;
  /** Where a refused key file is reported, once per state of the file on disk. */
  readonly log?: ((line: string) => void) | undefined;
}

/**
 * The host's static ML-KEM keys and its signed suite record (contract v1.14), in `suite-keys.json` (0600). Each read
 * rotates the key once it is 30 days old, keeps the one before for its 7-day grace, re-signs on every change with a
 * higher seq, and refuses a file others can read.
 */
export class SuiteKeyStore {
  readonly #dir: string;
  readonly #path: string;
  readonly #identity: HostIdentity;
  readonly #hybrid: boolean;
  readonly #requireHybrid: boolean;
  readonly #now: () => number;
  readonly #seed: () => Uint8Array;
  readonly #log: (line: string) => void;
  /** The key file's stamp when it was last refused: while it is unchanged, the refusal stands without a read or a lock. */
  #refusedAt: string | undefined;
  #cached: { readonly stamp: string | undefined; readonly stored: Stored; readonly suite: HostSuite } | undefined;

  constructor(stateDir: string, identity: HostIdentity, options: SuiteKeyOptions = {}) {
    if (options.requireHybrid === true && options.rollbackPq === true) {
      throw new Error("--require-pq cannot be combined with --rollback-pq");
    }
    this.#dir = ensureStateDir(stateDir);
    this.#path = join(this.#dir, FILE);
    this.#identity = identity;
    this.#hybrid = options.rollbackPq !== true;
    this.#requireHybrid = options.requireHybrid === true;
    this.#now = options.now ?? Date.now;
    this.#seed = options.seed ?? (() => crypto.getRandomValues(new Uint8Array(SEED_BYTES)));
    this.#log = options.log ?? (() => undefined);
  }

  /**
   * The suite, or undefined when the key file is refused (shared with other users, or unreadable): the host then speaks
   * X25519 only and publishes no record. A refusal is logged once and held until the file changes on disk, so neither a
   * handshake nor an unauthenticated `/v1/suite` request can make the host lock or log again for it.
   */
  available(): HostSuite | undefined {
    const stamp = fileStamp(this.#path);
    if (this.#refusedAt !== undefined && this.#refusedAt === stamp) return undefined;
    try {
      const suite = this.suite();
      this.#refusedAt = undefined;
      return suite;
    } catch (error) {
      this.#refusedAt = fileStamp(this.#path) ?? stamp;
      this.#log(`suite keys unavailable, X25519 only: ${messageOf(error)}`);
      return undefined;
    }
  }

  get requireHybrid(): boolean {
    return this.#requireHybrid;
  }

  get rollbackPq(): boolean {
    return !this.#hybrid;
  }

  /** The current suite: from memory while the file is unchanged on disk and nothing is due, so a handshake costs one stat. */
  suite(): HostSuite {
    const now = this.#now();
    const cached = this.#cached;
    if (cached !== undefined && cached.stamp === fileStamp(this.#path) && !this.#due(cached.stored, now))
      return cached.suite;
    const stored = withStateLock(this.#dir, () => this.#settled(now));
    if (cached !== undefined && JSON.stringify(cached.stored) === JSON.stringify(stored)) {
      this.#cached = { ...cached, stamp: fileStamp(this.#path) };
      return cached.suite;
    }
    const current = kemKeygen(base64urlDecode(stored.current.seed));
    const previous = stored.previous === undefined ? [] : [kemKeygen(base64urlDecode(stored.previous.seed))];
    const record = encodeSuiteRecord(
      {
        hostId: this.#identity.hostId,
        seq: stored.seq,
        issuedAt: stored.current.createdAt,
        expiresAt: stored.current.createdAt + RECORD_LIFETIME_MS,
        suites: { x25519: true, hybrid: stored.hybrid },
        requireHybrid: stored.requireHybrid,
        kemKey: current.publicKey,
      },
      this.#identity.sign.secretKey,
    );
    const suite = { record, kemKeys: [current, ...previous] };
    this.#cached = { stamp: fileStamp(this.#path), stored, suite };
    return suite;
  }

  /** Whether `stored` must change at `now`: a rotation, the end of a grace, or a suite-policy switch. */
  #due(stored: Stored, now: number): boolean {
    return (
      now - stored.current.createdAt >= KEM_ROTATE_MS ||
      (stored.previous !== undefined && now >= stored.previous.until) ||
      stored.hybrid !== this.#hybrid ||
      stored.requireHybrid !== this.#requireHybrid
    );
  }

  /** The stored state as of `now`: created, rotated, its grace ended or its policy switch changed, and saved. */
  #settled(now: number): Stored {
    const read = this.#read();
    let next: Stored = read ?? {
      seq: 1,
      hybrid: this.#hybrid,
      requireHybrid: this.#requireHybrid,
      current: this.#fresh(now),
    };
    if (!this.#due(next, now) && read !== undefined) return next;
    if (now - next.current.createdAt >= KEM_ROTATE_MS) {
      const previous = { seed: next.current.seed, until: now + KEM_GRACE_MS };
      next = { ...next, seq: next.seq + 1, current: this.#fresh(now), previous };
    }
    if (next.previous !== undefined && now >= next.previous.until) next = { ...next, previous: undefined };
    if (next.hybrid !== this.#hybrid || next.requireHybrid !== this.#requireHybrid) {
      next = { ...next, seq: next.seq + 1, hybrid: this.#hybrid, requireHybrid: this.#requireHybrid };
    }
    if (read === undefined || JSON.stringify(read) !== JSON.stringify(next)) {
      writePrivateJson(this.#path, { version: 1, ...next });
    }
    return next;
  }

  #fresh(now: number): Stored["current"] {
    return { seed: base64urlEncode(this.#seed()), createdAt: now };
  }

  #read(): Stored | undefined {
    const value = readJson(this.#path);
    if (value === undefined) return undefined;
    refuseIfShared(this.#path, "delete it for new suite keys (clients then fetch the new record)");
    return parse(value);
  }
}

const fail = (): never => {
  throw new Error(`${FILE}: unsupported format`);
};

function parse(value: unknown): Stored {
  if (!isRecord(value) || value["version"] !== 1) return fail();
  const { seq, requireHybrid, current, previous } = value;
  const hybrid = value["hybrid"] === undefined ? true : value["hybrid"];
  if (
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    typeof hybrid !== "boolean" ||
    typeof requireHybrid !== "boolean" ||
    (!hybrid && requireHybrid)
  ) {
    return fail();
  }
  if (!isRecord(current) || typeof current["seed"] !== "string" || typeof current["createdAt"] !== "number")
    return fail();
  const stored = { seq, hybrid, requireHybrid, current: { seed: current["seed"], createdAt: current["createdAt"] } };
  if (previous === undefined) return stored;
  if (!isRecord(previous) || typeof previous["seed"] !== "string" || typeof previous["until"] !== "number")
    return fail();
  return { ...stored, previous: { seed: previous["seed"], until: previous["until"] } };
}
