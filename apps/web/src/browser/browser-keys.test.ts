import { describe, expect, test } from "bun:test";
import { actionFor } from "../keys/actions.ts";
import { defaultKeymap } from "../keys/defaults.ts";
import { triggerFromEvent } from "../keys/trigger.ts";
import { browserChords, browserKeyAt, steppedZoom } from "./browser-keys.ts";
import { browserKeyOf } from "./use-browser-keys.ts";

const press = (code: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}) => ({
  code,
  ctrlKey: mods.ctrl === true,
  altKey: mods.alt === true,
  shiftKey: mods.shift === true,
  metaKey: mods.meta === true,
});

const inPane = { inBrowserPane: true, editing: false };

describe("a focused browser pane runs a browser's standard keys (#3449)", () => {
  test("macOS: Cmd keys as Safari and Chrome bind them", () => {
    const cases = [
      [press("KeyL", { meta: true }), "address"],
      [press("KeyR", { meta: true }), "reload"],
      [press("KeyR", { meta: true, shift: true }), "hard-reload"],
      [press("BracketLeft", { meta: true }), "back"],
      [press("BracketRight", { meta: true }), "forward"],
      [press("ArrowLeft", { meta: true }), "back"],
      [press("ArrowRight", { meta: true }), "forward"],
      [press("KeyF", { meta: true }), "find"],
      [press("KeyG", { meta: true }), "find-next"],
      [press("KeyG", { meta: true, shift: true }), "find-previous"],
      [press("Equal", { meta: true }), "zoom-in"],
      [press("Equal", { meta: true, shift: true }), "zoom-in"],
      [press("Minus", { meta: true }), "zoom-out"],
      [press("Digit0", { meta: true }), "zoom-reset"],
    ] as const;
    for (const [event, key] of cases) expect(browserKeyOf(event, "mac", false)).toBe(key);
    // Ctrl is no browser key on a Mac: Ctrl+L, Ctrl+R reach the page.
    expect(browserKeyOf(press("KeyL", { ctrl: true }), "mac", false)).toBeNull();
    expect(browserKeyOf(press("F5"), "mac", false)).toBeNull();
  });

  test("Windows and Linux: Ctrl, Alt and function keys as Chrome, Edge and Firefox bind them", () => {
    const cases = [
      [press("KeyL", { ctrl: true }), "address"],
      [press("KeyD", { alt: true }), "address"],
      [press("F6"), "address"],
      [press("KeyR", { ctrl: true }), "reload"],
      [press("F5"), "reload"],
      [press("KeyR", { ctrl: true, shift: true }), "hard-reload"],
      [press("F5", { ctrl: true }), "hard-reload"],
      [press("F5", { shift: true }), "hard-reload"],
      [press("ArrowLeft", { alt: true }), "back"],
      [press("ArrowRight", { alt: true }), "forward"],
      [press("KeyF", { ctrl: true }), "find"],
      [press("F3"), "find-next"],
      [press("F3", { shift: true }), "find-previous"],
      [press("Equal", { ctrl: true }), "zoom-in"],
      [press("Minus", { ctrl: true }), "zoom-out"],
      [press("Digit0", { ctrl: true }), "zoom-reset"],
    ] as const;
    for (const [event, key] of cases) expect(browserKeyOf(event, "other", false)).toBe(key);
    // Cmd (Super) keys are no browser key off a Mac.
    expect(browserKeyOf(press("KeyL", { meta: true }), "other", false)).toBeNull();
  });

  test("edit keys stay with the page and the address field: no copy, paste, cut, select-all, undo or redo is taken", () => {
    for (const code of ["KeyC", "KeyV", "KeyX", "KeyA", "KeyZ", "KeyY"]) {
      expect(browserKeyOf(press(code, { meta: true }), "mac", false)).toBeNull();
      expect(browserKeyOf(press(code, { ctrl: true }), "other", false)).toBeNull();
    }
    expect(browserKeyOf(press("KeyZ", { meta: true, shift: true }), "mac", false)).toBeNull();
  });

  test("in the address or find field, Cmd+Left/Right move the caret instead of going back or forward", () => {
    expect(browserKeyOf(press("ArrowLeft", { meta: true }), "mac", true)).toBeNull();
    expect(browserKeyOf(press("ArrowRight", { meta: true }), "mac", true)).toBeNull();
    expect(browserKeyOf(press("KeyL", { meta: true }), "mac", true)).toBe("address");
    expect(browserKeyOf(press("ArrowLeft", { alt: true }), "other", true)).toBe("back");
  });

  test("outside a browser pane no chord is a browser key, so a terminal keeps every one of its keys", () => {
    for (const platform of ["mac", "other"] as const) {
      for (const [trigger, action] of defaultKeymap(platform)) {
        expect(browserKeyAt(trigger, platform, { inBrowserPane: false, editing: false })).toBeNull();
        // The keymap entry itself is unchanged: a terminal pane still runs it.
        expect(actionFor(action)).not.toBeNull();
      }
    }
  });

  test("every browser chord a page hands to the app reads back as a browser key", () => {
    for (const platform of ["mac", "other"] as const)
      for (const chord of browserChords(platform)) {
        const trigger = triggerFromEvent({
          code: chord.code,
          ctrlKey: chord.control,
          altKey: chord.alt,
          shiftKey: chord.shift,
          metaKey: chord.meta,
        });
        expect(trigger).not.toBeNull();
        expect(browserKeyAt(trigger ?? "", platform, inPane)).not.toBeNull();
      }
  });

  test("zoom steps as Chromium's, held at its bounds", () => {
    expect(steppedZoom(1, "zoom-in")).toBe(1.1);
    expect(steppedZoom(1, "zoom-out")).toBe(0.9);
    expect(steppedZoom(1.5, "zoom-reset")).toBe(1);
    expect(steppedZoom(5, "zoom-in")).toBe(5);
    expect(steppedZoom(0.25, "zoom-out")).toBe(0.25);
    expect(steppedZoom(1.05, "zoom-in")).toBe(1.1);
  });
});
