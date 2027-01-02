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
const fake: {
  values: Map<string, unknown>;
  commit: "complete" | "abort";
  abortCause: Error;
  throwOnTransaction: Error | null;
} = {
  values: new Map(),
  commit: "complete",
  abortCause: new Error("transaction aborted"),
  throwOnTransaction: null,
};

class FakeDb extends EventTarget {
  closed = false;
  close(): void {
    this.closed = true;
  }
  transaction() {
    if (fake.throwOnTransaction !== null) {
      const error = fake.throwOnTransaction;
      fake.throwOnTransaction = null;
      throw error;
    }
    if (this.closed) throw new DOMException("The database connection is closing.", "InvalidStateError");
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
  }
}

let db = new FakeDb();

const realIndexedDB = Reflect.get(globalThis, "indexedDB");
Reflect.set(globalThis, "indexedDB", { open: () => settle({ result: db }) });
afterAll(() => Reflect.set(globalThis, "indexedDB", realIndexedDB));

describe("deviceStore", () => {
  test("a failed open is retried on the next call", async () => {
    let opens = 0;
    db = new FakeDb();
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

  test("a close or versionchange event clears the cached connection so the next call reopens", async () => {
    let opens = 0;
    const openedDbs: FakeDb[] = [];
    fake.values = new Map([["k", "v1"]]);
    fake.commit = "complete";
    Reflect.set(globalThis, "indexedDB", {
      open: () => {
        opens += 1;
        const next = new FakeDb();
        openedDbs.push(next);
        return settle({ result: next });
      },
    });
    // Force the previous cached db to close first so this test starts with a tracked handle.
    db.dispatchEvent(new Event("close"));
    expect(await deviceStore.get("k")).toBe("v1");
    expect(opens).toBe(1);

    // Safari fires "close" when suspending the tab; next read opens a new connection.
    openedDbs[0]?.dispatchEvent(new Event("close"));
    expect(await deviceStore.get("k")).toBe("v1");
    expect(opens).toBe(2);

    // Another tab triggers "versionchange"; old handle is closed and next write opens a fresh one.
    openedDbs[1]?.dispatchEvent(new Event("versionchange"));
    expect(openedDbs[1]?.closed).toBe(true);
    await deviceStore.put("k", "v2");
    expect(opens).toBe(3);
    expect(fake.values.get("k")).toBe("v2");
    db = openedDbs[2] ?? db;
  });

  test("InvalidStateError from db.transaction resets the connection and retries once for get and put", async () => {
    let opens = 0;
    const openedDbs: FakeDb[] = [];
    fake.values = new Map([["k", "initial"]]);
    fake.commit = "complete";
    Reflect.set(globalThis, "indexedDB", {
      open: () => {
        opens += 1;
        const next = new FakeDb();
        openedDbs.push(next);
        return settle({ result: next });
      },
    });
    // Close the prior cached handle so this test owns a clean initial open.
    db.dispatchEvent(new Event("close"));
    expect(await deviceStore.get("k")).toBe("initial");
    expect(opens).toBe(1);

    // Next get hits InvalidStateError on the cached handle (no close event fired) and retries once.
    fake.throwOnTransaction = new DOMException("The database connection is closing.", "InvalidStateError");
    expect(await deviceStore.get("k")).toBe("initial");
    expect(opens).toBe(2);

    // Put hits InvalidStateError and retries once cleanly.
    fake.throwOnTransaction = new DOMException("The database connection is closing.", "InvalidStateError");
    await deviceStore.put("k", "updated");
    expect(opens).toBe(3);
    expect(fake.values.get("k")).toBe("updated");

    // Non-InvalidStateError propagates immediately without reopening.
    fake.throwOnTransaction = new DOMException("missing store", "NotFoundError");
    await expect(deviceStore.get("k")).rejects.toThrow("missing store");
    expect(opens).toBe(3);
    db = openedDbs[2] ?? db;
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
