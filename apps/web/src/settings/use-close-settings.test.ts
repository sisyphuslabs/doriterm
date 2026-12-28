import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { fieldTakesEscape } from "./use-close-settings.ts";

let field: HTMLInputElement;
let heard: string[] = [];
let taken: boolean[] = [];

/** Hands Escape to fieldTakesEscape from the window, before the field, as Settings' own key listener does. */
const onKeyDown = (event: KeyboardEvent): void => {
  taken.push(fieldTakesEscape(event));
};

const escape = (): boolean =>
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

beforeAll(() => {
  GlobalRegistrator.register();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  field = document.createElement("input");
  field.type = "search";
  document.body.append(field);
  heard = [];
  taken = [];
  // What a controlled field's owner listens for: React's onChange is an `input` listener that reads the value.
  field.addEventListener("input", () => heard.push(field.value));
  window.addEventListener("keydown", onKeyDown, { capture: true });
});

afterEach(() => {
  window.removeEventListener("keydown", onKeyDown, { capture: true });
  field.remove();
});

test("Escape clears a search with text itself, not leaving it to the browser, and tells the field's owner (#5400)", () => {
  field.value = "zzz";
  const notPrevented = escape();
  expect(field.value).toBe("");
  expect(heard).toEqual([""]);
  expect(taken).toEqual([true]);
  expect(notPrevented).toBe(false);
});

test("Escape in an empty search is left for Settings to close", () => {
  const notPrevented = escape();
  expect(heard).toEqual([]);
  expect(taken).toEqual([false]);
  expect(notPrevented).toBe(true);
});
