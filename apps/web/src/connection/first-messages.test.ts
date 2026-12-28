import { expect, test } from "bun:test";
import { firstMessagesIn } from "./first-messages.ts";

const RELAY = "wss://relay.example";
const page = (kept: Map<string, string>) =>
  firstMessagesIn({
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  });

test("a relay's word outlasts a reload, and is its own", () => {
  const kept = new Map<string, string>();
  page(kept).learned(RELAY);
  expect(page(kept).has(RELAY)).toBe(true);
  expect(page(kept).has("wss://other.example")).toBe(false);
});

test("a relay that was forgotten is not used again until it says so anew", () => {
  const kept = new Map<string, string>();
  page(kept).learned(RELAY);
  page(kept).forget(RELAY);
  expect(page(kept).has(RELAY)).toBe(false);
  page(kept).learned(RELAY);
  expect(page(kept).has(RELAY)).toBe(true);
});
