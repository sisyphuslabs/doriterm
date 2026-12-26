import { expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "../json.ts";
import { HcRpcError } from "../jsonrpc.ts";
import { UnansweredWriteError } from "./sent-write.ts";
import { type DocEdit, LayoutDoc, type UnsavedEdits } from "./sync.ts";

const unanswered = (): Promise<never> => new Promise(() => undefined);

/** Counts the writes that have reached the core, for a test to wait for the one it needs. */
function sends() {
  let count = 0;
  const waiting = new Map<number, () => void>();
  return {
    note: (): void => waiting.get((count += 1))?.(),
    until: (nth: number): Promise<void> =>
      count >= nth ? Promise.resolve() : new Promise((resolve) => waiting.set(nth, resolve)),
  };
}

/** The core's document, its keys sorted as the core stores them. `lost`: what a write before a reload comes to. */
function core() {
  const held: { value: JsonValue; version: number } = { value: { spaces: [] }, version: 1 };
  const state = { lost: "nothing" as "nothing" | "write" | "answer", sent: 0 };
  const sent = sends();
  const put = (value: JsonValue): void => {
    held.value = Object.fromEntries(Object.entries(value as JsonObject).toSorted(([a], [b]) => (a < b ? -1 : 1)));
    held.version += 1;
  };
  const page = async () => {
    const doc = new LayoutDoc(
      {
        get: async () => ({ ...held }),
        set: async (_on, value, at) => {
          state.sent += 1;
          sent.note();
          if (state.lost === "write") return unanswered();
          if (at !== held.version) {
            throw new HcRpcError({ code: -32000, message: "conflict", data: { kind: "conflict" } });
          }
          put(value);
          return state.lost === "answer" ? unanswered() : { version: held.version };
        },
      },
      null,
      () => undefined,
    );
    await doc.refresh();
    return doc;
  };
  return { held, state, sent, put, page };
}

const add =
  (key: string): DocEdit =>
  (doc) => ({ [key]: true, ...doc });
const swap: DocEdit = (now) => ({ ...now, order: ((now?.["order"] ?? []) as string[]).toReversed() });

/** Two edits made while the first one's write is out, then the page goes: what it knows is unsaved. */
async function leave(where: ReturnType<typeof core>, lost: "write" | "answer") {
  const doc = await where.page();
  where.state.lost = lost;
  void doc.edit(add("split"));
  void doc.edit(add("file"));
  await where.sent.until(1);
  const unsaved = doc.unsaved();
  where.state.lost = "nothing";
  if (unsaved === null) throw new Error("nothing is unsaved");
  return unsaved;
}

test.each(["write", "answer"] as const)(
  "a reload that loses the first edit's %s loses neither edit once the next page resumes (#5050)",
  async (lost) => {
    const where = core();
    const unsaved = await leave(where, lost);
    expect(where.state.sent).toBe(1);
    const next = await where.page();
    expect(await next.resume(unsaved)).toBe(true);
    expect(where.held.value).toEqual({ spaces: [], split: true, file: true });
    // A duplicated browser tab holds the same note: there is nothing left for it to do.
    const duplicate = await where.page();
    expect(await duplicate.resume(unsaved)).toBe(false);
  },
);

test.each(["write", "answer"] as const)(
  "another device's change after a lost %s stands, and the unsaved edits are dropped",
  async (lost) => {
    const where = core();
    const unsaved = await leave(where, lost);
    where.put({ ...(where.held.value as JsonObject), theirs: true });
    const before = { ...where.held };
    const next = await where.page();
    expect(await next.resume(unsaved)).toBe(false);
    expect(where.held).toEqual(before);
  },
);

test("another device's change between the next page's read and its write stands too", async () => {
  const where = core();
  const unsaved = await leave(where, "write");
  const next = await where.page();
  where.put({ spaces: [], theirs: true });
  expect(await next.resume(unsaved)).toBe(false);
  expect(where.held.value).toEqual({ spaces: [], theirs: true });
});

test("another device that puts the earlier document back has undone the edits: they stay undone", async () => {
  const where = core();
  const unsaved = await leave(where, "answer");
  where.put({ spaces: [] });
  const next = await where.page();
  expect(await next.resume(unsaved)).toBe(false);
  expect(where.held.value).toEqual({ spaces: [] });
});

test.each(["write", "answer"] as const)(
  "an adoption shown once saved, its %s lost, takes no later edit down with it",
  async (lost) => {
    const where = core();
    const doc = await where.page();
    where.state.lost = lost;
    let made = 0;
    void doc.edit((now) => ({ ...now, adopted: (made += 1) }), "once saved");
    void doc.edit(add("split"));
    await where.sent.until(1);
    const unsaved = doc.unsaved();
    where.state.lost = "nothing";
    if (unsaved === null) throw new Error("nothing is unsaved");
    const next = await where.page();
    expect(await next.resume(unsaved)).toBe(true);
    expect(where.held.value).toEqual({ adopted: 1, spaces: [], split: true });
  },
);

test("a waiting edit that makes an id, sent while the page is hidden, takes no later edit down with it", async () => {
  const held: { value: JsonValue; version: number } = { value: { spaces: [] }, version: 1 };
  const answers: (() => void)[] = [];
  const sent = sends();
  const calls = {
    get: async () => ({ ...held }),
    set: (_on: string | null, value: JsonValue) => {
      held.value = value;
      const version = (held.version += 1);
      sent.note();
      return new Promise<{ version: number }>((resolve) => answers.push(() => resolve({ version })));
    },
  };
  const kept: { note: UnsavedEdits | null } = { note: null };
  const doc: LayoutDoc = new LayoutDoc(
    calls,
    null,
    () => undefined,
    undefined,
    () => (kept.note = doc.unsaved()),
  );
  await doc.refresh();
  let id = 0;
  const mint =
    (key: string): DocEdit =>
    (now) => ({ ...now, [key]: (id += 1) });
  for (const key of ["a", "b", "c"]) void doc.edit(mint(key));
  await sent.until(1);
  // The first is answered, so the second goes out, with an id of its own, and lands; then the page dies.
  answers[0]?.();
  await sent.until(2);
  const left = structuredClone(kept.note);
  if (left === null) throw new Error("nothing is unsaved");

  const next = new LayoutDoc(calls, null, () => undefined);
  await next.refresh();
  const resumed = next.resume(left);
  await sent.until(3);
  answers.at(-1)?.();
  expect(await resumed).toBe(true);
  expect(Object.keys(held.value as JsonObject)).toEqual(["spaces", "a", "b", "c"]);
});

test("an edit made again after its lost answer, which had landed, is not made twice by the next page", async () => {
  const held: { value: JsonValue; version: number } = { value: { order: ["x", "y"] }, version: 1 };
  let link: "dies" | "up" | "hangs" = "dies";
  const sent = sends();
  const calls = {
    get: async () => {
      if (link === "dies" && held.version > 1) throw new Error("link closed");
      return { ...held };
    },
    set: async (_on: string | null, value: JsonValue) => {
      sent.note();
      if (link === "hangs") return unanswered();
      held.value = value;
      held.version += 1;
      if (link === "dies") throw new Error("link closed");
      return { version: held.version };
    },
  };
  const doc = new LayoutDoc(calls, null, () => undefined);
  await doc.refresh();
  const cause: unknown = await doc.edit(swap).catch((error: unknown) => error);
  if (!(cause instanceof UnansweredWriteError)) throw new Error("the write was answered");

  link = "up";
  await doc.refresh();
  link = "hangs";
  void doc.edit(add("other"));
  void doc.edit(swap, "at once", cause.sent);
  await sent.until(2);
  const unsaved = doc.unsaved();
  link = "up";
  if (unsaved === null) throw new Error("nothing is unsaved");
  const next = new LayoutDoc(calls, null, () => undefined);
  await next.refresh();
  expect(await next.resume(unsaved)).toBe(true);
  expect(held.value).toEqual({ order: ["y", "x"], other: true });
});

test("nothing is unsaved with no edit waiting, or once all are saved", async () => {
  const where = core();
  const doc = await where.page();
  expect(doc.unsaved()).toBeNull();
  await Promise.all([doc.edit(add("split")), doc.edit(add("file"))]);
  expect(doc.unsaved()).toBeNull();
});
