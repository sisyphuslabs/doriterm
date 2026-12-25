import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { LayoutDocs } from "./docs.ts";

// bun test has no sessionStorage: this map is one browser tab's.
const items = new Map<string, string>();
beforeEach(() => {
  items.clear();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  });
});
afterEach(() => void Reflect.deleteProperty(globalThis, "sessionStorage"));

/** The core's document, and pages over it; while `held`, no write reaches it. */
function core() {
  const doc: { value: JsonValue; version: number } = { value: { spaces: [] }, version: 1 };
  const state = { held: false };
  const page = async () => {
    const first = Promise.withResolvers<void>();
    const docs = new LayoutDocs(
      {
        get: async () => ({ ...doc }),
        set: async (_on, value) => {
          if (state.held) return new Promise<never>(() => undefined);
          doc.value = value;
          doc.version += 1;
          return { version: doc.version };
        },
      },
      () => first.resolve(),
      { name: "layout", reading: () => false },
    );
    docs.sync(new Set([null]), false);
    await first.promise;
    const live = docs.live(null);
    if (live === undefined) throw new Error("the layout is not read");
    return { docs, live };
  };
  return { doc, state, page };
}

test("edits waiting as the page goes away are saved by this tab's next page, ahead of that page's own (#5050)", async () => {
  const { doc, state, page } = core();
  const { docs, live } = await page();
  state.held = true;
  void live.edit((now) => ({ ...now, split: true }));
  void live.edit((now) => ({ ...now, file: true }));
  expect(items.size).toBe(0);
  docs.away(true);

  state.held = false;
  const next = await page();
  await next.live.edit((now) => ({ ...now, onlyIf: now?.["file"] === true }));
  expect(doc.value).toEqual({ spaces: [], split: true, file: true, onlyIf: true });
  expect(items.size).toBe(0);
});

test("an edit made while the page is hidden is kept too, should the browser discard the page then", async () => {
  const { doc, state, page } = core();
  const { docs, live } = await page();
  state.held = true;
  void live.edit((now) => ({ ...now, split: true }));
  docs.away(true);
  void live.edit((now) => ({ ...now, file: true }));

  state.held = false;
  await (await page()).live.edit(() => null);
  expect(doc.value).toEqual({ spaces: [], split: true, file: true });
});

test.each(["{", "[]", '{"docs":3}'])(
  "a note this version cannot read (%s) is no note, and the layout still shows",
  async (note) => {
    const { doc, page } = core();
    items.set("doriface.unsaved.layout.", note);
    const { live } = await page();
    expect(live.state).toEqual({ phase: "ready", doc: { spaces: [] }, version: 1 });
    await live.edit(() => null);
    expect(doc.version).toBe(1);
    expect(items.size).toBe(0);
  },
);

test("a page that comes back into view keeps nothing written down, and one that saves while hidden drops it", async () => {
  const { state, page } = core();
  const { docs, live } = await page();
  state.held = true;
  void live.edit((now) => ({ ...now, split: true }));
  docs.away(true);
  expect(items.size).toBe(1);
  docs.away(false);
  expect(items.size).toBe(0);

  state.held = false;
  const other = await page();
  other.docs.away(true);
  await other.live.edit((now) => ({ ...now, split: true }));
  expect(items.size).toBe(0);
});
