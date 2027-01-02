import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MeshConnections } from "./mesh-connections.ts";
import { type MemberConnection } from "./held-members.ts";
import { type ConnectionSettings, DEFAULT_SETTINGS, loadSettings } from "./settings.ts";

// Every window of the app holds its own copy of the paired machines and writes to the one localStorage they share.

/** One member's store: it dials nothing, and says the name a host's hello gave when the test does. */
class NamedStore implements MemberConnection {
  settings: ConnectionSettings;
  readonly state: MemberConnection["state"] = { phase: "unconfigured" };
  readonly #listeners = new Set<() => void>();

  constructor(settings: ConnectionSettings) {
    this.settings = settings;
  }

  /** The host answered with this name, which the window keeps beside the machine (#496). */
  answersAs(hostName: string): void {
    this.settings = { ...this.settings, hostName };
    for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {}
  adopt(): void {}
  stop(): void {}
  retryNow(): void {}
  update(settings: ConnectionSettings): void {
    this.settings = settings;
  }
  relabel(settings: ConnectionSettings): void {
    this.settings = settings;
  }
  restoring(): void {}
  restartsLocalHost(): void {}
  hostStartFailed(): void {}
}

const paired = (hostId: string): ConnectionSettings => ({ ...DEFAULT_SETTINGS, hostId, hostKey: `key-${hostId}` });

/** A window as it opens: it reads what is saved then, and only then. */
function openWindow() {
  const stores = new Map<string, NamedStore>();
  const mesh = new MeshConnections(loadSettings(), (settings) => {
    const store = new NamedStore(settings);
    stores.set(settings.hostId, store);
    return store;
  });
  const machine = (hostId: string): NamedStore => {
    const store = stores.get(hostId);
    if (store === undefined) throw new Error(`this window does not reach ${hostId}`);
    return store;
  };
  return { mesh, machine };
}

const savedMachines = (): Record<string, string> =>
  Object.fromEntries(loadSettings().members.map(({ hostId, hostName }) => [hostId, hostName]));

const items = new Map<string, string>();
let full = false;

beforeEach(() => {
  items.clear();
  full = false;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) throw new DOMException("no room", "QuotaExceededError");
        items.set(key, value);
      },
      removeItem: (key: string) => void items.delete(key),
    },
  });
  openWindow().mesh.pair(paired("a"));
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("a machine paired in one window stays paired whatever another open window saves", () => {
  test("a host's new name heard in the other window", () => {
    const [first, second] = [openWindow(), openWindow()];
    second.mesh.pair(paired("b"));
    first.machine("a").answersAs("Studio");
    expect(savedMachines()).toEqual({ a: "Studio", b: "" });
  });

  test("an edit to how the other window dials", () => {
    const [first, second] = [openWindow(), openWindow()];
    second.mesh.pair(paired("b"));
    first.mesh.edit({ mode: "relay" });
    expect(savedMachines()).toEqual({ a: "", b: "" });
  });

  test("another pairing in the other window", () => {
    const [first, second] = [openWindow(), openWindow()];
    second.mesh.pair(paired("b"));
    first.mesh.pair(paired("c"));
    expect(savedMachines()).toEqual({ a: "", b: "", c: "" });
  });
});

test("a pairing storage had no room for is saved with the next write that fits", () => {
  const { mesh, machine } = openWindow();
  full = true;
  mesh.pair(paired("b"));
  mesh.select("a");
  full = false;
  machine("a").answersAs("Studio");
  expect(savedMachines()).toEqual({ a: "Studio", b: "" });
});

test("starting over leaves no machine another window had paired", () => {
  const [first, second] = [openWindow(), openWindow()];
  second.mesh.pair(paired("b"));
  first.mesh.update(DEFAULT_SETTINGS);
  expect(savedMachines()).toEqual({});
});
