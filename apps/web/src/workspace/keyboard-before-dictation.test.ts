import { afterEach, expect, test } from "bun:test";
import { trackKeyboardAtPress } from "./keyboard-before-dictation.ts";

const aborts: AbortController[] = [];
afterEach(() => {
  for (const abort of aborts.splice(0)) abort.abort();
});

/** A page whose keyboard is up or down as the spec sets it, and its presses as the browser dispatches them. */
function page(up = false) {
  const keyboard = { up };
  const target = new EventTarget();
  const abort = new AbortController();
  aborts.push(abort);
  const atPress = trackKeyboardAtPress(target, () => keyboard.up, abort.signal);
  return { keyboard, atPress, press: () => target.dispatchEvent(new Event("pointerdown")), abort };
}

test("no press yet reads as no keyboard", () => {
  expect(page(true).atPress()).toBe(false);
});

test("the keyboard is read as the press begins, not after the press has taken it down (#2638)", () => {
  const phone = page(true);
  phone.press();
  // The mic's press moves the focus off the terminal, and the keyboard goes with it.
  phone.keyboard.up = false;
  expect(phone.atPress()).toBe(true);
});

test("each press reads the keyboard anew", () => {
  const phone = page(true);
  phone.press();
  phone.keyboard.up = false;
  phone.press();
  expect(phone.atPress()).toBe(false);
});

test("once aborted, a press reads nothing", () => {
  const phone = page(false);
  phone.abort.abort();
  phone.keyboard.up = true;
  phone.press();
  expect(phone.atPress()).toBe(false);
});
