import { expect, test } from "bun:test";
import { STORAGE_MARK_PATH, markWhenOpen, readStorageMark, storageClearedStore } from "./storage-mark.ts";

type Call = { readonly url: string; readonly method: string };

function fetcher(answer: () => Response) {
  const calls: Call[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, method: init?.method ?? "GET" });
    return Promise.resolve(answer());
  };
  return { calls, fetch };
}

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
      for (const listener of [...listeners]) listener();
      await Promise.resolve();
    },
  };
}

test.each([
  { body: { paired: true }, status: 200, cleared: true },
  { body: { paired: false }, status: 200, cleared: false },
  { body: { paired: "yes" }, status: 200, cleared: false },
  { body: {}, status: 404, cleared: false },
])("an empty launch reads the mark $body ($status) as cleared=$cleared", async ({ body, status, cleared }) => {
  storageClearedStore.set(false);
  const f = fetcher(() => Response.json(body, { status }));
  expect(await readStorageMark(f.fetch)).toBe(cleared);
  expect(storageClearedStore.value).toBe(cleared);
  expect(f.calls).toEqual([{ url: STORAGE_MARK_PATH, method: "GET" }]);
});

test("a mark that cannot be read is no notice, never a failed launch", async () => {
  storageClearedStore.set(false);
  expect(await readStorageMark(() => Promise.reject(new TypeError("offline")))).toBe(false);
  expect(storageClearedStore.value).toBe(false);
});

test("the device is marked once, when its first connection opens", async () => {
  const f = fetcher(() => new Response(null, { status: 204 }));
  const s = openingStore("unconfigured");
  markWhenOpen(s.store, f.fetch);
  await s.emit("connecting");
  expect(f.calls).toEqual([]);
  await s.emit("open");
  await s.emit("reconnecting");
  await s.emit("open");
  expect(f.calls).toEqual([{ url: STORAGE_MARK_PATH, method: "POST" }]);
  expect(s.listeners.size).toBe(0);
});

test("a device already open at launch is marked at once", async () => {
  const f = fetcher(() => new Response(null, { status: 204 }));
  const s = openingStore("open");
  markWhenOpen(s.store, f.fetch);
  await Promise.resolve();
  expect(f.calls).toEqual([{ url: STORAGE_MARK_PATH, method: "POST" }]);
  expect(s.listeners.size).toBe(0);
});
