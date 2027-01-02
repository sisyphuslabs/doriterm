import type { RecordEntry, RecordStore, SealedRecord } from "./screen-records.ts";

/** The browser's record store in memory, with what it holds to read. */
export function memoryRecords() {
  const held = new Map<string, { readonly entry: RecordEntry; readonly record: SealedRecord }>();
  const records: RecordStore = {
    get: async (name) => held.get(name)?.record,
    put: async (entry, record, evict) => {
      held.set(entry.name, { entry, record });
      for (const name of evict([...held.values()].map((one) => one.entry))) held.delete(name);
    },
    remove: async (gone) => {
      for (const name of held.keys()) if (gone(name)) held.delete(name);
    },
  };
  return { held, records };
}
