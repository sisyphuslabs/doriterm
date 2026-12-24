import { describe, expect, test } from "bun:test";
import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { HcRpcError } from "../jsonrpc.ts";
import { UnansweredWriteError } from "./sent-write.ts";
import { type DocCalls, LayoutDoc } from "./sync.ts";

/** The core keeps a document with its keys sorted, so what is read back is never written the same way as what was sent. */
function sorted(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((each: JsonValue) => sorted(each));
  if (!isJsonObject(value)) return value;
  const keys = Object.keys(value).toSorted();
  return Object.fromEntries(keys.map((key) => [key, sorted(value[key] ?? null)]));
}

/** What the core does with the write whose answer is lost: takes it at once, only when `land` is called, or never. */
type Fate = "taken" | "late" | "never";

/** A core whose connection closes under the first write; reads fail too until the link is back, when `down`. */
function core(fate: Fate, down = true) {
  let value: JsonValue = { spaces: [], count: 0 };
  let version = 1;
  let first = true;
  let linkUp = true;
  let late: (() => void) | undefined;
  const take = (next: JsonValue, at: number): number => {
    if (at !== version) throw new HcRpcError({ code: -32000, message: "conflict", data: { kind: "conflict" } });
    value = sorted(next);
    version += 1;
    return version;
  };
  const calls: DocCalls = {
    get: async () => {
      if (!linkUp) throw new Error("connection is closed");
      return { value, version };
    },
    set: async (_on, next, at) => {
      if (!first) return { version: take(next, at) };
      first = false;
      if (fate === "taken") take(next, at);
      if (fate === "late") late = () => void take(next, at);
      linkUp = !down;
      throw new Error("link closed");
    },
  };
  return {
    calls,
    /** Another device adds its own field to the document as it stands. */
    otherDevice: (name: string): void => void take({ ...(value as JsonObject), [name]: true }, version),
    back: (): void => {
      linkUp = true;
    },
    land: (): void => late?.(),
    now: () => ({ value, version }),
  };
}

/** An edit that is wrong when made twice, whose new key sorts before the ones the document holds. */
const addOne = (doc: JsonObject | null): JsonObject => ({ ...doc, count: Number(doc?.["count"]) + 1, by: "me" });

async function lostAnswer(held: ReturnType<typeof core>) {
  const doc = new LayoutDoc(held.calls, null, () => undefined);
  await doc.refresh();
  const refusal: unknown = await doc.edit(addOne).catch((cause: unknown) => cause);
  if (!(refusal instanceof UnansweredWriteError)) throw new Error(`not left unanswered: ${String(refusal)}`);
  held.back();
  return { refusal, again: () => doc.edit(addOne, "at once", refusal.sent) };
}

describe("an edit whose write was never answered, made again once the link is back", () => {
  test("is not written again when the first write landed", async () => {
    const held = core("taken");
    const { refusal, again } = await lostAnswer(held);
    expect(refusal.message).toBe("link closed");
    expect(await again()).toBe(true);
    expect(held.now()).toEqual({ value: { spaces: [], count: 1, by: "me" }, version: 2 });
  });

  test("is written when the first write never arrived", async () => {
    const held = core("never");
    const { again } = await lostAnswer(held);
    expect(await again()).toBe(true);
    expect(held.now()).toEqual({ value: { spaces: [], count: 1, by: "me" }, version: 2 });
  });

  test("is not written on top of the first write when that lands only after the document was read again", async () => {
    const held = core("late", false);
    const { again } = await lostAnswer(held);
    held.land();
    expect(await again()).toBe(true);
    expect(held.now()).toEqual({ value: { spaces: [], count: 1, by: "me" }, version: 2 });
  });

  test("is written on the other device's document when that took the version the first write was made for", async () => {
    const held = core("never");
    const { again } = await lostAnswer(held);
    held.otherDevice("theirs");
    expect(await again()).toBe(true);
    expect(held.now()).toEqual({ value: { spaces: [], count: 1, by: "me", theirs: true }, version: 3 });
  });

  test("is refused as unconfirmed, with nothing written, when another device wrote on top of the first write", async () => {
    const held = core("taken");
    const { again } = await lostAnswer(held);
    held.otherDevice("theirs");
    await expect(again()).rejects.toMatchObject({ kind: "unconfirmed" });
    expect(held.now()).toEqual({ value: { spaces: [], count: 1, by: "me", theirs: true }, version: 3 });
  });
});

test("a write that landed counts as saved at once when the document can still be read", async () => {
  const held = core("taken", false);
  const doc = new LayoutDoc(held.calls, null, () => undefined);
  await doc.refresh();
  expect(await doc.edit(addOne)).toBe(true);
  expect(held.now().version).toBe(2);
});
