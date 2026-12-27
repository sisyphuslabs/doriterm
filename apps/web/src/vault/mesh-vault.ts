import {
  type EntryRead,
  EMPTY_VAULT,
  holderMemory,
  strangerMemory,
  recipientPins,
  keepOwnEntries,
  type Keyholder,
  type KeyProtection,
  maintain,
  openersOf,
  opensVault,
  parseVaultDoc,
  type MemberSigner,
  readEntry,
  resolveVault,
  type VaultContext,
  type VaultDoc,
  withOwnCopy,
  writeEntry,
  type RecipientPinsSnapshot,
} from "@doriface/vault";
import { RevisionLedger } from "typevault/core";
import type { KeyValueStore } from "../storage/idb.ts";
import { syncVault, type VaultReplica } from "./vault-sync.ts";

export const SONIOX_ENTRY = "soniox";
export const SONIOX_DEFAULTS = { model: "stt-rt-v6", baseUrl: "https://api.soniox.com" } as const;

export interface MeshMember {
  readonly mesh: string;
  /** signPubs of the current members, from this device's verified mesh records. */
  readonly members: ReadonlySet<string>;
  /** signPubs those records revoke. */
  readonly removed: ReadonlySet<string>;
  /** The signed mesh records `members` and `removed` were read from, for a keyholder that checks them itself. */
  readonly records: readonly unknown[];
  readonly self: MemberSigner;
}

/**
 * One membership's vault, taken from one selection: the key that signs for it and the machines that hold its copies
 * (review of #2890). Read separately, the two could name different meshes, and one mesh's signature would reach the other.
 */
export interface VaultScope {
  readonly member: MeshMember;
  readonly replicas: () => Promise<readonly VaultReplica[]>;
}

export interface MeshVaultDeps {
  /** This device's place in the selected machine's mesh, or undefined when it has none there. */
  readonly scope: () => Promise<VaultScope | undefined>;
  readonly key: () => Promise<Keyholder>;
  readonly storage: KeyValueStore;
  readonly now: () => string;
  /**
   * Hands the keyholder the records and the document a round works on before it may wrap anything (the desktop app's
   * main process, #2828); absent where the keyholder trusts the page.
   */
  readonly vouch?: (input: VaultVouch) => Promise<void>;
}

/** What the desktop keyholder checks before a round: the mesh, this member, its signed records and the merged document. */
export interface VaultVouch {
  readonly mesh: string;
  readonly self: string;
  readonly records: readonly unknown[];
  readonly doc: VaultDoc;
}

/** What Settings shows about the Soniox key: never the key itself. */
export type SonioxView =
  | { readonly kind: "none" }
  | { readonly kind: "locked" }
  | { readonly kind: "rolled-back" }
  | {
      readonly kind: "saved";
      readonly model: string;
      readonly baseUrl: string;
      readonly rev: number;
      /** How many member devices hold a key to it now. */
      readonly openers: number;
      /** A device that could open it was removed: the key should be replaced at Soniox. */
      readonly replace: boolean;
    };

export interface VaultMember {
  readonly signPub: string;
  readonly protection: KeyProtection;
  readonly self: boolean;
  readonly opens: boolean;
}

export interface MeshVaultSnapshot {
  /** `joining`: connected, while this device is not (yet) in the selected machine's mesh (`admission.ts` says why). */
  readonly phase: "loading" | "joining" | "offline" | "ready" | "failed";
  readonly message?: string;
  readonly soniox: SonioxView;
  readonly members: readonly VaultMember[];
  readonly protection: KeyProtection | undefined;
  /** Members whose new vault key waits for the owner to confirm it on a desktop; until then the old key is used. */
  readonly keyChangesWaiting: number;
}

export interface SonioxKey {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
}

const LEDGER = "vault-ledger";
/** Per mesh, as the copy is: the holder memory keeps one generation, and another mesh's would push it out. */
const HOLDERS = "vault-holders";
/**
 * This device's own copy of a mesh's vault, the same ciphertext a machine holds: machines that lost theirs get it back,
 * where a vault kept by machines alone was started again without its entries.
 */
const OWN_COPY = "vault-copy";
const forMesh = (key: string, mesh: string): string => `${key}:${mesh}`;
const STRANGERS = "vault-strangers";
const PINS = "vault-recipient-pins";
const INITIAL: MeshVaultSnapshot = {
  phase: "loading",
  soniox: { kind: "none" },
  members: [],
  protection: undefined,
  keyChangesWaiting: 0,
};

function ledgerOf(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((pair): pair is [string, number] => Number.isSafeInteger(pair[1])),
  );
}

function stringsOf(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
  );
}

function pinsOf(value: unknown): RecipientPinsSnapshot {
  if (typeof value !== "object" || value === null) return { pinned: {}, pending: {} };
  const record = value as Record<string, unknown>;
  return { pinned: stringsOf(record["pinned"]), pending: stringsOf(record["pending"]) };
}

function holdersOf(value: unknown): Record<string, string[]> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([tier, holders]) =>
      Array.isArray(holders) ? [[tier, holders.filter((holder): holder is string => typeof holder === "string")]] : [],
    ),
  );
}

const text = (read: EntryRead & { kind: "open" }, field: string, fallback: string): string => {
  const value = read.payload.fields[field]?.value;
  return typeof value === "string" && value !== "" ? value : fallback;
};

/**
 * This device's view of the mesh vault: syncs the `doriface-vault` document with every reachable machine, keeps the
 * vault (announcing this device, wrapping new members, rotating after a removal), and reads and writes the Soniox entry.
 * Decrypted values are returned to the caller only by `sonioxKey()`; the snapshot never holds one.
 */
export class MeshVault {
  readonly #deps: MeshVaultDeps;
  readonly #listeners = new Set<() => void>();
  #snapshot: MeshVaultSnapshot = INITIAL;
  #doc: VaultDoc | undefined;
  #docMesh: string | undefined;
  #ledger: RevisionLedger | undefined;
  readonly #memories = new Map<string, ReturnType<typeof holderMemory>>();
  #strangers: ReturnType<typeof strangerMemory> | undefined;
  #pins: ReturnType<typeof recipientPins> | undefined;

  constructor(deps: MeshVaultDeps) {
    this.#deps = deps;
  }

  get snapshot(): MeshVaultSnapshot {
    return this.#snapshot;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  sync(): Promise<void> {
    return this.#round(async (doc) => doc);
  }

  /**
   * With no connection the vault needs a machine, member or not: a paired device becomes a member on its next
   * connection (#3069), so it is never told to join a mesh.
   */
  offline(): void {
    this.#set({ ...INITIAL, phase: "offline" });
  }

  /** Encrypts the Soniox entry on this device and writes it to every reachable machine; the key never leaves in clear. */
  saveSoniox(key: SonioxKey): Promise<void> {
    const fields = {
      $default: { type: "secret", value: key.apiKey },
      model: { type: "text", value: key.model },
      base_url: { type: "text", value: key.baseUrl },
    } as const;
    return this.#round(async (doc, ctx) => writeEntry(doc, ctx, SONIOX_ENTRY, fields), true);
  }

  /**
   * The Soniox key in memory, for one dictation; undefined when there is none this device can open. A page that holds
   * no copy for the selected mesh yet (nothing opened Settings since it loaded) syncs one first.
   */
  async sonioxKey(): Promise<SonioxKey | undefined> {
    const before = (await this.#context())?.ctx;
    if (before !== undefined && (this.#doc === undefined || this.#docMesh !== before.mesh)) await this.sync();
    const ctx = (await this.#context())?.ctx;
    if (ctx === undefined) return undefined;
    // The document read last belongs to the mesh it was synced for; another mesh's selection does not open it.
    const synced = this.#docMesh === ctx.mesh ? this.#doc : undefined;
    let read = await readEntry(synced ?? EMPTY_VAULT, ctx, SONIOX_ENTRY);
    // Machines that could not be read, or on a generation no device has sealed to this one yet: its own copy still opens.
    if (read.kind !== "open") read = await readEntry(await this.#ownCopy(ctx.mesh), ctx, SONIOX_ENTRY);
    if (read.kind !== "open") return undefined;
    return {
      apiKey: text(read, "$default", ""),
      model: text(read, "model", SONIOX_DEFAULTS.model),
      baseUrl: text(read, "base_url", SONIOX_DEFAULTS.baseUrl),
    };
  }

  async #context(): Promise<
    | { readonly ctx: VaultContext; readonly scope: VaultScope; readonly memory: ReturnType<typeof holderMemory> }
    | undefined
  > {
    const scope = await this.#deps.scope();
    const member = scope?.member;
    if (scope === undefined || member === undefined || !member.members.has(member.self.signPub)) return undefined;
    this.#ledger ??= new RevisionLedger(ledgerOf(await this.#deps.storage.get(LEDGER)));
    this.#strangers ??= strangerMemory(stringsOf(await this.#deps.storage.get(STRANGERS)));
    this.#pins ??= recipientPins(pinsOf(await this.#deps.storage.get(PINS)));
    const { records: _records, ...membership } = member;
    const memory = this.#memories.get(member.mesh) ?? (await this.#loadMemory(member.mesh));
    this.#memories.set(member.mesh, memory);
    const ctx = {
      ...membership,
      key: await this.#deps.key(),
      ledger: this.#ledger,
      memory,
      strangers: this.#strangers,
      pins: this.#pins,
      now: this.#deps.now,
    };
    return { ctx, scope, memory };
  }

  /** A device that updates finds the one memory every mesh shared; tier ids are unique, so it holds for its own mesh. */
  async #loadMemory(mesh: string): Promise<ReturnType<typeof holderMemory>> {
    const held = (await this.#deps.storage.get(forMesh(HOLDERS, mesh))) ?? (await this.#deps.storage.get(HOLDERS));
    return holderMemory(holdersOf(held));
  }

  async #ownCopy(mesh: string): Promise<VaultDoc> {
    return parseVaultDoc(await this.#deps.storage.get(forMesh(OWN_COPY, mesh)));
  }

  /** One sync: `step` acts on the vault after this device's maintenance, with the entries of its own copy in it. */
  async #round(step: (doc: VaultDoc, ctx: VaultContext) => Promise<VaultDoc>, rethrow = false): Promise<void> {
    try {
      const scoped = await this.#context();
      if (scoped === undefined) return this.#set({ ...INITIAL, phase: "joining" });
      const { ctx, scope, memory } = scoped;
      const vouch = this.#deps.vouch;
      const { member } = scope;
      const own = await this.#ownCopy(ctx.mesh);
      const { doc } = await syncVault(
        await scope.replicas(),
        async (merged) => {
          const start = withOwnCopy(merged, own, ctx);
          await vouch?.({ mesh: member.mesh, self: member.self.signPub, records: member.records, doc: start });
          return step(await keepOwnEntries(await maintain(start, ctx), own, ctx), ctx);
        },
        ctx.mesh,
      );
      this.#doc = doc;
      this.#docMesh = ctx.mesh;
      // Before the ledger: a copy older than the ledger's marks would be refused as rolled back.
      if (await opensVault(doc, ctx)) await this.#deps.storage.put(forMesh(OWN_COPY, ctx.mesh), doc);
      if (this.#ledger?.dirty === true) {
        await this.#deps.storage.put(LEDGER, this.#ledger.snapshot());
        this.#ledger.saved();
      }
      await this.#deps.storage.put(forMesh(HOLDERS, ctx.mesh), memory.snapshot());
      if (this.#strangers !== undefined) await this.#deps.storage.put(STRANGERS, this.#strangers.snapshot());
      if (this.#pins !== undefined) await this.#deps.storage.put(PINS, this.#pins.snapshot());
      this.#set(await this.#view(doc, ctx));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      this.#set({ ...this.#snapshot, phase: "failed", message });
      if (rethrow) throw cause;
    }
  }

  async #view(doc: VaultDoc, ctx: VaultContext): Promise<MeshVaultSnapshot> {
    const resolved = resolveVault(doc, ctx);
    const { devices } = resolved;
    const holders = openersOf(doc, ctx, resolved);
    const members = [...devices.values()].map((device) => ({
      signPub: device.signPub,
      protection: device.protection,
      self: device.signPub === ctx.self.signPub,
      opens: holders.has(device.signPub),
    }));
    const read = await readEntry(doc, ctx, SONIOX_ENTRY);
    const soniox: SonioxView =
      read.kind === "open"
        ? {
            kind: "saved",
            model: text(read, "model", SONIOX_DEFAULTS.model),
            baseUrl: text(read, "base_url", SONIOX_DEFAULTS.baseUrl),
            rev: read.rev,
            openers: members.filter((member) => member.opens).length,
            replace: read.payload.needsRotation === true,
          }
        : read.kind === "missing"
          ? { kind: "none" }
          : { kind: read.kind };
    const keyChangesWaiting = ctx.pins?.pending().size ?? 0;
    return { phase: "ready", soniox, members, protection: ctx.key.protection, keyChangesWaiting };
  }

  #set(next: MeshVaultSnapshot): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}
