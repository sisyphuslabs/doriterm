import {
  base64urlDecode,
  base64urlEncode,
  CloseCode,
  createPairingOffer,
  type HostPairingSecret,
  PAIRING_CODE_ATTEMPTS,
  type PairingOffer,
  PairingGuard,
  pairingSlotOf,
} from "@doriface/crypto";
import { join } from "node:path";
import {
  createPrivateBytes,
  ensureStateDir,
  isRecord,
  readJson,
  removeFile,
  stringField,
  writePrivateJson,
} from "./files.ts";
import { DEFAULT_LOCK_TIMEOUT_MS, withStateLock } from "./lock.ts";
import { type Scope, scopesOf } from "./scopes.ts";

const FILE = "pairing.json";
const VERSION = 3;
/** The folder in the state dir for the files of offers that connect without asking, and how this host names each. */
export const INVITES = "invites";
const INVITE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Where the typed code's relay slot stands: `pending` until the running host's uplink answers. */
export type SlotStatus = "pending" | "registered" | "unavailable";

export interface PendingPairing extends PairingOffer {
  readonly slot: SlotStatus;
  /** Typed-code attempts the host has answered for this offer; at {@link PAIRING_CODE_ATTEMPTS} the code is retired. */
  readonly codeAttempts: number;
  /** A mesh offer admits a machine into the mesh (a join); otherwise it pairs a device (contract v1.5). */
  readonly mesh: boolean;
  /** An agent offer (#2939): a device that redeems it waits for an owner's approval before it is stored. */
  readonly agent: boolean;
  /** Optional capability label shown to callers; it never grants access by itself. */
  readonly scope?: string | undefined;
  /** Pairs a device for MCP only, and what its sessions may do. */
  readonly mcp?: readonly Scope[] | undefined;
  /** Why the owner is not asked before the device is paired. An offer without a reason asks. */
  readonly unasked?: Unasked | undefined;
  /** The name this host gave the file in `invites` that holds a script's link; the file is deleted with the offer. */
  readonly file?: string | undefined;
}

/**
 * `auto`: `doriface-host pair --auto`, for the first device of a new host. `app`: shown by this computer's own app, as a QR
 * code or a link.
 */
const UNASKED = ["auto", "app"] as const;
export type Unasked = (typeof UNASKED)[number];
/** How long a script's offer lives: it uses the link at once. */
export const AUTO_OFFER_TTL_MS = 2 * 60 * 1000;
const unaskedIn = (value: Readonly<Record<string, unknown>>) => {
  const reason = UNASKED.find((known) => known === value["unasked"]);
  return reason === undefined ? {} : { unasked: reason };
};

const mcpIn = (value: Readonly<Record<string, unknown>>) =>
  value["mcp"] === undefined ? {} : { mcp: scopesOf(value["mcp"]) };

export const codeRetired = (pending: PendingPairing): boolean => pending.codeAttempts >= PAIRING_CODE_ATTEMPTS;

/** The offer as the control socket carries it: JSON, with the link secret in base64url. */
export const pendingToWire = (pending: PendingPairing) => ({
  code: pending.code,
  linkSecret: base64urlEncode(pending.linkSecret),
  expiresAt: pending.expiresAt,
  slot: pending.slot,
  codeAttempts: pending.codeAttempts,
  mesh: pending.mesh,
  agent: pending.agent,
  ...(pending.scope === undefined ? {} : { scope: pending.scope }),
  ...(pending.mcp === undefined ? {} : { mcp: pending.mcp }),
  ...(pending.unasked === undefined ? {} : { unasked: pending.unasked }),
});

export function pendingFromWire(value: unknown): PendingPairing {
  if (!isRecord(value)) throw new Error("the running host sent a malformed pairing");
  const { code, linkSecret, expiresAt, slot, codeAttempts, mesh, agent } = value;
  const knownSlot = slot === "pending" || slot === "registered" || slot === "unavailable";
  if (
    typeof code !== "string" ||
    typeof linkSecret !== "string" ||
    typeof expiresAt !== "number" ||
    typeof codeAttempts !== "number" ||
    (mesh !== undefined && typeof mesh !== "boolean") ||
    (agent !== undefined && typeof agent !== "boolean") ||
    !knownSlot
  ) {
    throw new Error("the running host sent a malformed pairing");
  }
  return {
    code,
    linkSecret: base64urlDecode(linkSecret),
    expiresAt,
    slot,
    codeAttempts,
    mesh: mesh === true,
    agent: agent === true,
    ...(typeof value["scope"] === "string" ? { scope: value["scope"] } : {}),
    ...mcpIn(value),
    ...unaskedIn(value),
  };
}

/** A claim on the live offer: the secret the handshake finishes with, and the step that burns the offer on success. */
export interface PairingClaim {
  readonly secret: HostPairingSecret;
  /** This claim's reservation used the code's last attempt; the code is retired from now on. */
  readonly retiredCode: boolean;
  /** The offer was an agent offer: the device waits for an owner's approval, until `expiresAt`. */
  readonly agent: boolean;
  /** What the offer lets an MCP device do; undefined pairs an ordinary device. */
  readonly mcp?: readonly Scope[] | undefined;
  readonly unasked?: Unasked | undefined;
  readonly expiresAt: number;
  /**
   * The handshake completed: burns the whole offer (code and link secret) and returns whether this was its first
   * success before expiry. It runs before the caller stores the device, so a crash or a failed store can never leave
   * the offer usable.
   */
  complete(now?: number): boolean;
}

export type ClaimRefusal = { readonly refused: number; readonly reason: string };

/**
 * Why a join on a device offer is refused: the one refusal of a typed-code join that keeps 4401, so the joiner pairs as a
 * device with the same code instead (#1492, `accept.ts`).
 */
export const JOIN_ON_DEVICE_OFFER = "a machine join on a device pairing offer";

/** A device pairing on a mesh offer, or a join on a device offer: refused before any answer, and not counted. */
const kindRefusal = (mesh: boolean): ClaimRefusal => ({
  refused: CloseCode.UnknownDevice,
  reason: mesh ? JOIN_ON_DEVICE_OFFER : "a device pairing on a mesh offer",
});

/**
 * The one pending pairing offer (pairing.json, 0600). `doriface-host pair` writes it, replacing any earlier one; the
 * running host claims it per pairing handshake, registers its relay slot, and deletes it once used or expired. Every
 * read-modify-write runs under the state lock, so a typed-code reservation and a new `pair` never overwrite each other.
 */
export class PairingStore {
  readonly #dir: string;
  readonly #path: string;
  readonly #log: (line: string) => void;
  readonly #lockTimeoutMs: number;
  #guard: PairingGuard | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(
    stateDir: string,
    log: (line: string) => void = () => {},
    options: { readonly lockTimeoutMs?: number } = {},
  ) {
    this.#dir = ensureStateDir(stateDir);
    this.#path = join(this.#dir, FILE);
    this.#log = log;
    this.#lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  }

  /** `ttlMs` shortens the offer's life below the default (`PAIRING_TTL_MS`), never lengthens it. */
  offer(
    now = Date.now(),
    mesh = false,
    agent = false,
    ttlMs?: number,
    scope?: string,
    mcp?: readonly Scope[],
    unasked?: Unasked,
  ): PendingPairing {
    const created = createPairingOffer(now);
    const pending = {
      ...created,
      ...(ttlMs === undefined ? {} : { expiresAt: Math.min(created.expiresAt, now + ttlMs) }),
      slot: "pending" as const,
      codeAttempts: 0,
      mesh,
      agent: agent && !mesh,
      ...(scope === undefined ? {} : { scope }),
      ...(mcp === undefined ? {} : { mcp }),
      ...(unasked === undefined ? {} : { unasked }),
    };
    this.#locked(() => {
      this.#dropFile();
      this.#write(pending);
    });
    return pending;
  }

  /**
   * Writes the link of an offer to a new file only this user can read, and returns its path. This host alone names it, in a
   * folder of the state dir, which no MCP session reads, and deletes it once the offer is used, expired or replaced.
   */
  intoFile(offer: PendingPairing, link: string): string {
    return this.#locked(() => {
      const current = this.read();
      if (current?.linkSecret.toHex() !== offer.linkSecret.toHex())
        throw new Error("another pairing replaced this offer: run it again");
      const file = crypto.randomUUID();
      this.#write({ ...current, file });
      try {
        const path = join(ensureStateDir(join(this.#dir, INVITES)), file);
        createPrivateBytes(path, Buffer.from(`${link}\n`));
        return path;
      } catch (error) {
        this.#removeIfHeld(current);
        throw error;
      }
    });
  }

  /** Replaces the code of the pending offer after a relay slot collision; keeps its expiry, link secret and count. */
  redraw(code: string): PendingPairing | undefined {
    return this.#locked(() => {
      const current = this.read();
      if (current === undefined || current.code !== code) return current;
      const next = { ...current, code: createPairingOffer().code, slot: "pending" as const };
      this.#write(next);
      return next;
    });
  }

  setSlot(code: string, slot: SlotStatus): void {
    this.#locked(() => {
      const current = this.read();
      if (current?.code === code && current.slot !== slot) this.#write({ ...current, slot });
    });
  }

  /**
   * Reserves one typed-code attempt on the session's relay slot, durably, before the host answers it: re-reads the
   * offer under the lock, requires it live, on `openSlot` and not retired, then writes the incremented count. A
   * failed write throws, so the caller answers nothing.
   */
  claimCode(openSlot: string, now = Date.now(), mesh = false): PairingClaim | ClaimRefusal {
    return this.#locked(() => {
      const pending = this.#live(now, (expired) => this.#removeIfHeld(expired));
      if ("refused" in pending) return pending;
      if (pending.mesh !== mesh) return kindRefusal(mesh);
      if (pairingSlotOf(pending.code) !== openSlot) {
        return { refused: CloseCode.UnknownDevice, reason: "the session's slot is not the offer's" };
      }
      if (codeRetired(pending)) return { refused: CloseCode.RateLimited, reason: "the typed code is retired" };
      const reserved = { ...pending, codeAttempts: pending.codeAttempts + 1 };
      this.#write(reserved);
      return this.#claim(reserved, { mode: "code", code: reserved.code }, codeRetired(reserved));
    });
  }

  /** Claims the live offer's link secret; link attempts are not counted (the secret has 256 bits). */
  claimLink(now = Date.now(), mesh = false): PairingClaim | ClaimRefusal {
    const pending = this.#live(now, (expired) => this.#removeIf(expired));
    if ("refused" in pending) return pending;
    if (pending.mesh !== mesh) return kindRefusal(mesh);
    return this.#claim(pending, { mode: "link", linkSecret: pending.linkSecret }, false);
  }

  /**
   * Withdraws a mesh offer, live or expired, because this host is joining another mesh (#1301); a device offer stays.
   * True when one was withdrawn: a claim already taken on it is never spent, so it cannot admit anyone later.
   */
  withdrawMesh(): boolean {
    return this.#locked(() => {
      const pending = this.read();
      if (pending?.mesh !== true) return false;
      this.#removeIfHeld(pending);
      return true;
    });
  }

  /** Deletes the offer once it expired, so its relay slot is released. */
  expire(now = Date.now()): void {
    const pending = this.read();
    if (pending !== undefined && now >= pending.expiresAt) this.#removeIf(pending);
  }

  read(): PendingPairing | undefined {
    const value = readJson(this.#path);
    if (value === undefined) return undefined;
    if (isRecord(value) && value["version"] === 2) {
      removeFile(this.#path);
      this.#log("pairing offer from an older doriface-host discarded; run doriface-host pair again");
      return undefined;
    }
    if (!isRecord(value) || value["version"] !== VERSION) throw new Error(`${FILE}: unsupported format`);
    const expiresAt = Date.parse(stringField(value, "expiresAt", FILE));
    const slot = value["slot"];
    const codeAttempts = value["codeAttempts"];
    const linkSecret = base64urlDecode(stringField(value, "linkSecret", FILE));
    if (Number.isNaN(expiresAt) || !Number.isSafeInteger(codeAttempts) || typeof codeAttempts !== "number") {
      throw new Error(`${FILE}: malformed`);
    }
    if (slot !== "pending" && slot !== "registered" && slot !== "unavailable") throw new Error(`${FILE}: bad slot`);
    if (linkSecret.byteLength !== 32) throw new Error(`${FILE}: bad link secret`);
    const mesh = value["mesh"] === true;
    const agent = value["agent"] === true;
    const code = stringField(value, "code", FILE);
    const file = typeof value["file"] === "string" ? { file: value["file"] } : {};
    return {
      code,
      linkSecret,
      expiresAt,
      slot,
      codeAttempts,
      mesh,
      agent,
      ...mcpIn(value),
      ...unaskedIn(value),
      ...file,
    };
  }

  /** Reports every change this store makes (a pairing used up or burned, a code redrawn, an attempt reserved). */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The live offer, or why there is none; `remove` deletes an expired one (with or without the lock held). */
  #live(now: number, remove: (expired: PendingPairing) => void): PendingPairing | ClaimRefusal {
    const pending = this.read();
    if (pending === undefined) return { refused: CloseCode.UnknownDevice, reason: "no pairing is pending" };
    if (now >= pending.expiresAt) {
      remove(pending);
      return { refused: CloseCode.UnknownDevice, reason: "the pairing offer expired" };
    }
    return pending;
  }

  #claim(pending: PendingPairing, secret: HostPairingSecret, retiredCode: boolean): PairingClaim {
    if (this.#guard?.offer.linkSecret.toHex() !== pending.linkSecret.toHex()) this.#guard = new PairingGuard(pending);
    const guard = this.#guard;
    return {
      secret,
      retiredCode,
      agent: pending.agent,
      mcp: pending.mcp,
      unasked: pending.unasked,
      expiresAt: pending.expiresAt,
      complete: (at = Date.now()) =>
        this.#locked(() => {
          if (pending.mesh && this.read()?.linkSecret.toHex() !== pending.linkSecret.toHex()) return false;
          const first = guard.use(at);
          if (first || guard.state === "expired") this.#removeIfHeld(pending);
          return first;
        }),
    };
  }

  #write(pending: PendingPairing): void {
    writePrivateJson(this.#path, {
      version: VERSION,
      code: pending.code,
      linkSecret: base64urlEncode(pending.linkSecret),
      expiresAt: new Date(pending.expiresAt).toISOString(),
      slot: pending.slot,
      codeAttempts: pending.codeAttempts,
      ...(pending.mesh ? { mesh: true } : {}),
      ...(pending.agent ? { agent: true } : {}),
      ...(pending.mcp === undefined ? {} : { mcp: pending.mcp }),
      ...(pending.unasked === undefined ? {} : { unasked: pending.unasked }),
      ...(pending.file === undefined ? {} : { file: pending.file }),
    });
    this.#changed();
  }

  #removeIf(offer: PendingPairing): void {
    this.#locked(() => this.#removeIfHeld(offer));
  }

  /** Removes the offer if the file still holds it (a newer `pair` may have replaced it); the caller holds the lock. */
  #removeIfHeld(offer: PendingPairing): void {
    if (this.read()?.linkSecret.toHex() !== offer.linkSecret.toHex()) return;
    this.#dropFile();
    removeFile(this.#path);
    this.#changed();
  }

  #dropFile(): void {
    const file = this.read()?.file;
    if (file !== undefined && INVITE.test(file)) removeFile(join(this.#dir, INVITES, file));
  }

  #locked<T>(fn: () => T): T {
    return withStateLock(this.#dir, fn, this.#lockTimeoutMs);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
