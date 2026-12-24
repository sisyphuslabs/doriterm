import { base64urlDecode, base64urlEncode } from "@doriface/crypto";
import type { KeyValueStore } from "./idb.ts";

/** `DorifaceKeys`: the app keeps the identity keys in the Keychain or Keystore and gives them out after its prompt. */
export interface NativeKeysPlugin {
  /** Shows the system prompt. `keys` holds every stored key, base64url by name; a cancelled prompt gives none. */
  unlock(): Promise<{ readonly unlocked: false } | { readonly unlocked: true; readonly keys: Record<string, string> }>;
  save(options: { readonly name: string; readonly key: string }): Promise<void>;
  remove(options: { readonly name: string }): Promise<void>;
}

export class KeysLockedError extends Error {
  override readonly name = "KeysLockedError";
  constructor() {
    super("This phone's keys are locked. Unlock Doriterm, then try again.");
  }
}

export type VaultPhase = "locked" | "unlocking" | "open";

/**
 * The identity keys of the iOS and Android apps (#707). They are read once, by one prompt when the app opens, and then
 * live in this page's memory only. Until then every read and write fails: an answer of "no key" would retire the mesh.
 */
export class KeyVault implements KeyValueStore {
  readonly #plugin: NativeKeysPlugin;
  readonly #listeners = new Set<() => void>();
  readonly #opened = Promise.withResolvers<void>();
  #keys: Map<string, Uint8Array> | undefined;
  #phase: VaultPhase = "locked";
  #failure: string | undefined;

  constructor(plugin: NativeKeysPlugin) {
    this.#plugin = plugin;
  }

  get phase(): VaultPhase {
    return this.#phase;
  }

  /** Why the last prompt could not be shown or read; a cancelled prompt is not a failure. */
  get failure(): string | undefined {
    return this.#failure;
  }

  /** Settles once the keys are open, however many prompts that takes. */
  get opened(): Promise<void> {
    return this.#opened.promise;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  async unlock(): Promise<void> {
    if (this.#phase !== "locked") return;
    this.#failure = undefined;
    this.#enter("unlocking");
    try {
      const answer = await this.#plugin.unlock();
      if (!answer.unlocked) return this.#enter("locked");
      this.#keys = new Map(Object.entries(answer.keys).map(([name, key]) => [name, keyBytes(name, key)]));
      this.#enter("open");
      this.#opened.resolve();
    } catch (error) {
      this.#failure = error instanceof Error ? error.message : String(error);
      this.#enter("locked");
    }
  }

  /** A missing key reads undefined, never null: a stored null is how WebKit answers a key it cannot unwrap (#4735). */
  async get(name: string): Promise<unknown> {
    const privateKey = this.#open().get(name);
    return privateKey === undefined ? undefined : { kind: "raw", privateKey: privateKey.slice() };
  }

  async put(name: string, value: unknown): Promise<void> {
    const keys = this.#open();
    if (value == null) {
      if (keys.has(name)) await this.#plugin.remove({ name });
      keys.delete(name);
      return;
    }
    const bytes = rawKey(value);
    // The loaders keep a key as bytes where a store refuses a CryptoKey, as some WebKit builds do (#1634).
    if (bytes === undefined) throw new DOMException("The app's key store keeps raw keys only.", "DataCloneError");
    const key = base64urlEncode(bytes);
    const held = keys.get(name);
    if (held !== undefined && base64urlEncode(held) === key) return;
    await this.#plugin.save({ name, key });
    keys.set(name, bytes.slice());
  }

  #open(): Map<string, Uint8Array> {
    if (this.#keys === undefined) throw new KeysLockedError();
    return this.#keys;
  }

  #enter(phase: VaultPhase): void {
    this.#phase = phase;
    for (const listener of this.#listeners) listener();
  }
}

function keyBytes(name: string, key: string): Uint8Array {
  const bytes = new Uint8Array(base64urlDecode(key));
  if (bytes.length !== 32) throw new Error(`The app's key store returned a damaged key (${name}).`);
  return bytes;
}

function rawKey(value: unknown): Uint8Array | undefined {
  const key: unknown = Reflect.get(Object(value), "kind") === "raw" ? Reflect.get(Object(value), "privateKey") : null;
  return key instanceof Uint8Array && key.length === 32 ? key : undefined;
}

const vaults = new WeakMap<KeyValueStore, KeyVault>();

/** From here on the identity keys of `store` are read from and written to `vault`, and nothing else of it is. */
export function keepKeysIn(store: KeyValueStore, vault: KeyVault): void {
  vaults.set(store, vault);
}

export const vaultOf = (store: KeyValueStore): KeyVault | undefined => vaults.get(store);
