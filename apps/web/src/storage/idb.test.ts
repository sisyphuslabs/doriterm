import { afterAll, describe, expect, test } from "bun:test";
import { legacyFontSize, TerminalConfigStore } from "../ghostty/config-store.ts";
import { deviceStore } from "./idb.ts";

type Fake = EventTarget & { result?: unknown; error?: Error | null };

/** An IDBRequest stand-in that settles on the next microtask. */
function settle(outcome: { readonly result: unknown } | { readonly error: Error }): Fake {
  const req: Fake = new EventTarget();
  queueMicrotask(() => {
    if ("error" in outcome) {
      req.error = outcome.error;
      req.dispatchEvent(new Event("error"));
    } else {
      req.result = outcome.result;
      req.dispatchEvent(new Event("success"));
    }
  });
  return req;
}

/**
 * One database for the whole file, since the store caches its open: writes succeed as requests, and
 * `fake.commit` decides whether each transaction then completes or aborts.
 */
const fake: { values: Map<string, unknown>; commit: "complete" | "abort"; abortCause: Error } = {
  values: new Map(),
  commit: "complete",
  abortCause: new Error("transaction aborted"),
};
const db = Object.assign(new EventTarget(), {
  transaction: () => {
    const tx: Fake = new EventTarget();
    let settled = false;
    const store = {
      get: (key: string) => {
        const req = settle({ result: fake.values.get(key) });
        // As in IndexedDB: a transaction with nothing more asked of it commits by itself.
        req.addEventListener("success", () =>
          queueMicrotask(() => {
            if (!settled) tx.dispatchEvent(new Event("complete"));
          }),
        );
        return req;
      },
      put: (value: unknown, key: string) => {
        settled = true;
        const req = settle({ result: key });
        req.addEventListener("success", () =>
          queueMicrotask(() => {
            if (fake.commit === "complete") {
              fake.values.set(key, value);
              tx.dispatchEvent(new Event("complete"));
              return;
            }
            // As in IndexedDB: an error event reaches the transaction before it aborts and sets error.
            tx.dispatchEvent(new Event("error"));
            tx.error = fake.abortCause;
            tx.dispatchEvent(new Event("abort"));
          }),
        );
        return req;
      },
    };
    const abort = (): void => {
      settled = true;
      queueMicrotask(() => tx.dispatchEvent(new Event("abort")));
    };
    return Object.assign(tx, { objectStore: () => store, abort });
  },
});

const realIndexedDB = Reflect.get(globalThis, "indexedDB");
Reflect.set(globalThis, "indexedDB", { open: () => settle({ result: db }) });
afterAll(() => Reflect.set(globalThis, "indexedDB", realIndexedDB));

describe("deviceStore", () => {
  test("a failed open is retried on the next call", async () => {
    let opens = 0;
    fake.values = new Map([["k", "stored"]]);
    fake.commit = "complete";
    Reflect.set(globalThis, "indexedDB", {
      open: () => {
        opens += 1;
        return opens === 1 ? settle({ error: new Error("blocked") }) : settle({ result: db });
      },
    });
    await expect(deviceStore.get("k")).rejects.toThrow("blocked");
    expect(await deviceStore.get("k")).toBe("stored");
    expect(opens).toBe(2);
  });

  test("a connection the browser closed is opened again on the next call", async () => {
    let opens = 0;
    fake.values = new Map([["k", "stored"]]);
    Reflect.set(globalThis, "indexedDB", {
      open: () => {
        opens += 1;
        return settle({ result: db });
      },
    });
    expect(await deviceStore.get("k")).toBe("stored");
    expect(opens).toBe(0);
    db.dispatchEvent(new Event("close"));
    expect(await deviceStore.get("k")).toBe("stored");
    expect(opens).toBe(1);
  });

  test("a put rejects when its transaction aborts after the request succeeded", async () => {
    fake.commit = "abort";
    const cause = new Error("quota exceeded while committing");
    fake.abortCause = cause;
    const failure = await deviceStore.put("k", "v").then(
      () => null,
      (rejected: unknown) => rejected,
    );
    expect(failure).toBe(cause);
  });

  test("a change is made on what is stored, and one that changes nothing writes nothing", async () => {
    fake.values = new Map([["k", 1]]);
    fake.commit = "complete";
    await deviceStore.change("k", (stored) => Number(stored) + 1);
    expect(fake.values.get("k")).toBe(2);
    fake.commit = "abort";
    await deviceStore.change("k", (stored) => stored);
    expect(fake.values.get("k")).toBe(2);
  });

  test("a change that throws aborts, keeps what is stored and rejects with its own reason", async () => {
    fake.values = new Map([["k", 1]]);
    fake.commit = "complete";
    const cause = new Error("saved by a newer version");
    const failure = await deviceStore
      .change("k", () => {
        throw cause;
      })
      .then(
        () => null,
        (rejected: unknown) => rejected,
      );
    expect(failure).toBe(cause);
    expect(fake.values.get("k")).toBe(1);
  });

  test("a change whose transaction does not commit rejects with why", async () => {
    fake.values = new Map([["k", 1]]);
    fake.commit = "abort";
    fake.abortCause = new Error("quota exceeded while committing");
    await expect(deviceStore.change("k", () => 2)).rejects.toThrow("quota exceeded while committing");
    expect(fake.values.get("k")).toBe(1);
  });

  test("an aborted migration write keeps the legacy font size", async () => {
    fake.values = new Map();
    fake.commit = "abort";
    fake.abortCause = new Error("transaction aborted");
    const items = new Map([["doriface.appearance", JSON.stringify({ fontSize: 18 })]]);
    const local = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    const store = new TerminalConfigStore(deviceStore, legacyFontSize(local));
    await store.loaded;
    expect(store.error?.message).toBe("transaction aborted");
    expect(JSON.parse(items.get("doriface.appearance") ?? "{}")).toEqual({ fontSize: 18 });
  });
});
