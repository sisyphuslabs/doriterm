import { describe, expect, test } from "bun:test";
import { memoryStore, type DocumentStore } from "../storage/idb.ts";
import { documentsOver } from "../storage/document-store.test-support.ts";
import { single } from "./config.ts";
import { TerminalConfigStore, legacyFontSize } from "./config-store.ts";

/** A store whose first get resolves only when the test says so. */
function gatedStore(stored: unknown): {
  readonly storage: DocumentStore;
  readonly release: () => void;
  readonly puts: unknown[];
} {
  const gate = Promise.withResolvers<void>();
  const puts: unknown[] = [];
  return {
    storage: documentsOver({
      get: async () => (await gate.promise, stored),
      put: async (_key, value) => void puts.push(value),
    }),
    release: () => gate.resolve(),
    puts,
  };
}

describe("TerminalConfigStore", () => {
  test("a change made before the stored config loads applies on top of it", async () => {
    const gated = gatedStore([["font-size", ["20"]]]);
    const store = new TerminalConfigStore(gated.storage);
    const early = store.update((current) => new Map([...current, ["cursor-style", ["bar"]]]));
    gated.release();
    await early;
    expect(single(store.config, "cursor-style")).toBe("bar");
    expect(single(store.config, "font-size")).toBe("20");
    expect(gated.puts.at(-1)).toEqual([
      ["font-size", ["20"]],
      ["cursor-style", ["bar"]],
    ]);
  });

  test("after a failed read, an update never overwrites what is stored", async () => {
    const puts: unknown[] = [];
    const store = new TerminalConfigStore(
      documentsOver({
        get: async () => {
          throw new Error("IndexedDB read failed");
        },
        put: async (_key, value) => void puts.push(value),
      }),
    );
    await store.update((current) => new Map([...current, ["cursor-style", ["bar"]]]));
    expect(puts).toEqual([]);
    expect(store.error?.message).toBe("IndexedDB read failed");
    expect(single(store.config, "cursor-style")).toBe("block");
  });

  test("a failed initial load lets no later update apply on an empty snapshot", async () => {
    const puts: unknown[] = [];
    const store = new TerminalConfigStore(
      documentsOver({ get: async () => undefined, put: async (_key, value) => void puts.push(value) }),
      {
        read: () => {
          throw new Error("legacy settings unreadable");
        },
        clear: () => undefined,
      },
    );
    await store.update((current) => new Map([...current, ["cursor-style", ["bar"]]]));
    await store.update((current) => new Map([...current, ["font-size", ["20"]]]));
    expect(puts).toEqual([]);
    expect(store.error?.message).toBe("legacy settings unreadable");
  });

  test("a successful migration clears the old font size from localStorage", async () => {
    const items = new Map<string, string>([["doriface.appearance", JSON.stringify({ theme: "day", fontSize: 18 })]]);
    const local = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    const store = new TerminalConfigStore(memoryStore(), legacyFontSize(local));
    await store.loaded;
    expect(single(store.config, "font-size")).toBe("13.5");
    expect(JSON.parse(items.get("doriface.appearance") ?? "{}")).toEqual({ theme: "day" });
  });

  test("the old font size stays in localStorage when the IndexedDB write fails", async () => {
    const items = new Map<string, string>([["doriface.appearance", JSON.stringify({ theme: "day", fontSize: 18 })]]);
    const local = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    const store = new TerminalConfigStore(
      documentsOver({
        get: async () => undefined,
        put: async () => {
          throw new Error("IndexedDB write failed");
        },
      }),
      legacyFontSize(local),
    );
    await store.loaded;
    expect(store.error?.message).toBe("IndexedDB write failed");
    expect(JSON.parse(items.get("doriface.appearance") ?? "{}")).toEqual({ theme: "day", fontSize: 18 });
  });

  test("an old appearance font size moves into font-size once", async () => {
    const gated = gatedStore(undefined);
    const store = new TerminalConfigStore(gated.storage, { read: () => 18, clear: () => undefined });
    gated.release();
    await store.loaded;
    expect(single(store.config, "font-size")).toBe("13.5");
    expect(gated.puts).toEqual([[["font-size", ["13.5"]]]]);
  });

  test("with nothing stored and no size to carry over, nothing is written and the old record is still cleared", async () => {
    const gated = gatedStore(undefined);
    let cleared = 0;
    const store = new TerminalConfigStore(gated.storage, { read: () => null, clear: () => void (cleared += 1) });
    gated.release();
    await store.loaded;
    expect(gated.puts).toEqual([]);
    expect(cleared).toBe(1);
    expect(store.error).toBeNull();
  });

  test("the legacy source ignores the old default and clear strips fontSize", () => {
    const items = new Map<string, string>([["doriface.appearance", JSON.stringify({ theme: "day", fontSize: 14 })]]);
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    const legacy = legacyFontSize(storage);
    expect(legacy.read()).toBeNull();
    legacy.clear();
    expect(JSON.parse(items.get("doriface.appearance") ?? "{}")).toEqual({ theme: "day" });
  });

  test("settings of a newer build stay stored through a change, a reset and an import here, and never apply here", async () => {
    const newer = ["cursor-trail", ["true", { length: 3 }]];
    const storage = memoryStore();
    await storage.put("terminal-config", [["font-size", ["20"]], newer]);
    const store = new TerminalConfigStore(storage);
    await store.update((current) => new Map([...current, ["font-size", ["21"]]]));
    expect(await storage.get("terminal-config")).toEqual([["font-size", ["21"]], newer]);
    await store.update(() => new Map());
    expect(await storage.get("terminal-config")).toEqual([newer]);
    expect([...store.config]).toEqual([]);
    // One a newer window saved after this one loaded stays too.
    const later = ["window-blur", ["12"]];
    await storage.put("terminal-config", [newer, later]);
    await store.update(() => new Map([["cursor-style", ["bar"]]]));
    expect(await storage.get("terminal-config")).toEqual([["cursor-style", ["bar"]], newer, later]);
  });
});
