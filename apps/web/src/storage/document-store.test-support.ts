import type { DocumentStore, KeyValueStore } from "./idb.ts";

/** A document store over a fake `get` and `put`, whose failures its `change` then meets too. */
export const documentsOver = ({ get, put }: KeyValueStore): DocumentStore => ({
  get,
  put,
  change: async (key, change) => {
    const stored = await get(key);
    const next = change(stored);
    if (next !== stored) await put(key, next);
  },
});
