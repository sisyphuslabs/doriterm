import { expect, test } from "bun:test";
import { guardedStorage } from "../storage/guarded.ts";
import { recoverChunk, trackPageExit } from "./chunk-recovery.ts";

const stale = (message = "Importing a module script failed.") =>
  Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: new TypeError(message) });

function tab() {
  const items = new Map<string, string>();
  const storage = guardedStorage({
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  });
  return storage;
}

test("one recovery per entry in a tab, including concurrent imports and a failed reload", () => {
  const storage = tab();
  const attempts: string[] = [];
  const load = (entry: string, event: Event) => recoverChunk(event, entry, storage, () => attempts.push(entry));
  const safari = stale("'text/html' is not a valid JavaScript MIME type for module script '/assets/old.js'");
  load("old", safari);
  expect(safari.defaultPrevented).toBe(true);
  load("old", stale());
  load("old", stale("Failed to fetch dynamically imported module: /assets/old.js"));
  expect(attempts).toEqual(["old"]);
  load("new", stale());
  expect(attempts).toEqual(["old", "new"]);
});

test("an evaluation error and a tab that cannot store a reload guard take the normal error path", () => {
  let reloads = 0;
  const reload = () => {
    reloads++;
  };
  const evaluation = stale("Cannot read properties of undefined");
  recoverChunk(evaluation, "old", tab(), reload);
  expect(evaluation.defaultPrevented).toBe(false);
  const blocked = stale();
  recoverChunk(blocked, "old", guardedStorage(undefined), reload);
  expect(blocked.defaultPrevented).toBe(false);
  expect(reloads).toBe(0);
});

test("a canceled import while navigating away leaves the retry available after a history restore (#4446)", () => {
  const page = new EventTarget();
  const storage = tab();
  let reloads = 0;
  const leaving = trackPageExit(page);
  const fail = () => recoverChunk(stale(), "build", storage, () => reloads++, leaving());
  page.dispatchEvent(new Event("beforeunload"));
  fail();
  expect(reloads).toBe(0);
  page.dispatchEvent(new Event("pageshow"));
  fail();
  fail();
  expect(reloads).toBe(1);
});

test("a navigation prevented by another listener leaves recovery enabled", () => {
  const page = new EventTarget();
  const leaving = trackPageExit(page);
  page.addEventListener("beforeunload", (event) => event.preventDefault());
  page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(leaving()).toBe(false);
});
