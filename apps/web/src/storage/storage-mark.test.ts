import { expect, test } from "bun:test";
import { KeepingStore, type StorageKeeping } from "./keep-storage.ts";
import { memoryStore } from "./idb.ts";
import {
  notePairingRemoved,
  STORAGE_MARK_PATH,
  markWhenOpen,
  readStorageMark,
  storageMarkStore,
} from "./storage-mark.ts";

type Call = { readonly url: string; readonly method: string; readonly body: unknown };

function fetcher(answer: () => Response) {
  const calls: Call[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init?.method ?? "GET", body });
    return Promise.resolve(answer());
  };
  return { calls, fetch };
}

/** Resolves once every queued promise callback has run: the next macrotask starts only after the microtask queue drains. */
const drained = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("a newer keep answer's POST waits for the one before it, and a failed POST does not stop the next", async () => {
  const pending: { readonly body: unknown; readonly settle: (ok: boolean) => void }[] = [];
  const fetch = (_url: string, init?: RequestInit): Promise<Response> =>
    new Promise((resolve, reject) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      pending.push({
        body,
        settle: (ok) => (ok ? resolve(new Response(null, { status: 204 })) : reject(new TypeError("offline"))),
      });
    });
  const keeping = new KeepingStore();
  markWhenOpen(openingStore("open").store, { container: "app", keeping }, fetch);
  keeping.set("best-effort");
  keeping.set("kept");
  await drained();
  expect(pending.map((p) => p.body)).toEqual([{ container: "app", kept: "unknown" }]);
  pending[0]?.settle(false);
  await drained();
  expect(pending.map((p) => p.body)).toEqual([
    { container: "app", kept: "unknown" },
    { container: "app", kept: "best-effort" },
  ]);
  pending[1]?.settle(true);
  await drained();
  expect(pending.map((p) => p.body).at(-1)).toEqual({ container: "app", kept: "kept" });
  expect(pending).toHaveLength(3);
});

function openingStore(initial: string) {
  const listeners = new Set<() => void>();
  let phase = initial;
  return {
    store: {
      get state() {
        return { phase };
      },
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
    },
    listeners,
    emit: async (next: string) => {
      phase = next;
      for (const listener of listeners) listener();
      await Promise.resolve();
    },
  };
}

test.each([
  {
    here: "app",
    body: { paired: true, container: "app", kept: "kept" },
    mark: { kind: "cleared", container: "app", kept: "kept" },
  },
  {
    here: "tab",
    body: { paired: true, container: "tab", kept: "best-effort" },
    mark: { kind: "cleared", container: "tab", kept: "best-effort" },
  },
  {
    here: "app",
    body: { paired: true, container: null, kept: null },
    mark: { kind: "cleared", container: null, kept: null },
  },
  // The Worker from before the mark named its container answers `paired` alone.
  { here: "tab", body: { paired: true }, mark: { kind: "cleared", container: null, kept: null } },
  {
    here: "app",
    body: { paired: true, container: "app", kept: "bogus" },
    mark: { kind: "cleared", container: "app", kept: null },
  },
  {
    here: "app",
    body: { paired: true, container: "app", kept: "unknown" },
    mark: { kind: "cleared", container: "app", kept: null },
  },
  // iOS copies Safari's cookies into an app added to the Home Screen (17.2+): the tab was paired, this app never was.
  { here: "app", body: { paired: true, container: "tab", kept: "kept" }, mark: { kind: "sibling", from: "tab" } },
  { here: "tab", body: { paired: true, container: "app", kept: "kept" }, mark: { kind: "sibling", from: "app" } },
  { here: "app", body: { paired: false, container: null, kept: null }, mark: { kind: "new" } },
  { here: "app", body: { paired: true, container: "x", kept: "kept" }, mark: { kind: "new" } },
  { here: "app", body: { paired: "yes" }, mark: { kind: "new" } },
] as const)("an empty $here launch reads $body as $mark", async ({ here, body, mark }) => {
  storageMarkStore.set({ kind: "new" });
  const f = fetcher(() => Response.json(body));
  expect(await readStorageMark(here, f.fetch)).toEqual(mark);
  expect(storageMarkStore.value).toEqual(mark);
  expect(f.calls).toEqual([{ url: STORAGE_MARK_PATH, method: "GET", body: undefined }]);
});

test("a mark that cannot be read is a new device, never a failed launch", async () => {
  storageMarkStore.set({ kind: "cleared", container: "app", kept: null });
  expect(await readStorageMark("app", () => Promise.reject(new TypeError("offline")))).toEqual({ kind: "new" });
  expect(storageMarkStore.value).toEqual({ kind: "new" });
  storageMarkStore.set({ kind: "cleared", container: "app", kept: null });
  expect(await readStorageMark("app", () => Promise.resolve(new Response(null, { status: 404 })))).toEqual({
    kind: "new",
  });
  expect(storageMarkStore.value).toEqual({ kind: "new" });
});

test("the device is marked when its first connection opens, with its container and the keep answer so far", async () => {
  const f = fetcher(() => new Response(null, { status: 204 }));
  const s = openingStore("unconfigured");
  const keeping = new KeepingStore();
  markWhenOpen(s.store, { container: "app", keeping }, f.fetch);
  await s.emit("connecting");
  expect(f.calls).toEqual([]);
  await s.emit("open");
  await s.emit("reconnecting");
  await s.emit("open");
  await drained();
  expect(f.calls).toEqual([{ url: STORAGE_MARK_PATH, method: "POST", body: { container: "app", kept: "unknown" } }]);
  expect(s.listeners.size).toBe(0);
});

test("each new keep answer after the mark is written again, so the wipe-proof mark says what the browser promised", async () => {
  const f = fetcher(() => new Response(null, { status: 204 }));
  const s = openingStore("open");
  const keeping = new KeepingStore();
  keeping.set("best-effort");
  markWhenOpen(s.store, { container: "tab", keeping }, f.fetch);
  await Promise.resolve();
  const answers: StorageKeeping[] = ["best-effort", "kept", "kept"];
  for (const answer of answers) keeping.set(answer);
  await drained();
  expect(f.calls.map((call) => call.body)).toEqual([
    { container: "tab", kept: "best-effort" },
    { container: "tab", kept: "kept" },
  ]);
  expect(s.listeners.size).toBe(0);
});

test("a pairing Doriterm dropped itself is told as that, whatever the marker says, until the device is paired again", async () => {
  const storage = memoryStore();
  const f = fetcher(() => Response.json({ paired: true, container: "app", kept: "kept" }));
  await notePairingRemoved(storage);
  expect(await readStorageMark("app", f.fetch, storage)).toEqual({ kind: "removed" });
  expect(await readStorageMark("app", () => Promise.reject(new TypeError("offline")), storage)).toEqual({
    kind: "removed",
  });
  markWhenOpen(openingStore("open").store, { container: "app", keeping: new KeepingStore() }, f.fetch, storage);
  await drained();
  expect(await readStorageMark("app", f.fetch, storage)).toEqual({ kind: "cleared", container: "app", kept: "kept" });
});
