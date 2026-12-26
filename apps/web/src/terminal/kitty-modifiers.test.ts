import { InputHandler } from "@wterm/dom";
import { expect, test } from "bun:test";

function inputHarness(flags = 5) {
  const sent: string[] = [];
  // Exercise the patched package's event handlers without mounting its DOM.
  const handler = Object.assign(Object.create(InputHandler.prototype), {
    localPreedit: "",
    commitLocalPreedit: () => {},
    pressedModifiers: new Set<string>(),
    deliveredKeys: new Set<string>(),
    suppressedKeyUps: new Set<string>(),
    getBridge: () => ({ kittyKeyboardFlags: () => flags }),
    onData: (data: string) => sent.push(data),
  });
  return {
    sent,
    key(type: "handleKeyDown" | "handleKeyUp", key: string, code: string, modifiers: KeyboardEventInit = {}) {
      handler[type]({
        key,
        code,
        getModifierState: () => false,
        preventDefault: () => {},
        stopPropagation: () => {},
        ...modifiers,
      });
    },
  };
}

test.each([
  ["Shift", { shiftKey: true }],
  ["Control", { ctrlKey: true }],
  ["Alt", { altKey: true }],
  ["Meta", { metaKey: true }],
] satisfies [string, KeyboardEventInit][])("an unmodified navigation key clears stale %s", (modifier, flags) => {
  const input = inputHarness();
  input.key("handleKeyDown", modifier, modifier + "Left", flags);
  input.key("handleKeyDown", "ArrowLeft", "ArrowLeft");
  expect(input.sent.at(-1)).toBe("\x1b[D");
});

test("either Shift can stay held, and an anonymous release clears the last one", () => {
  const input = inputHarness();
  const shift = { shiftKey: true };
  input.key("handleKeyDown", "Shift", "ShiftLeft", shift);
  input.key("handleKeyDown", "Shift", "ShiftRight", shift);
  input.key("handleKeyUp", "Shift", "ShiftLeft", shift);
  input.key("handleKeyDown", "ArrowLeft", "ArrowLeft", shift);
  expect(input.sent.at(-1)).toBe("\x1b[1;2D");
  input.key("handleKeyUp", "Shift", "");
  input.key("handleKeyDown", "ArrowLeft", "ArrowLeft");
  expect(input.sent.at(-1)).toBe("\x1b[D");
});

test("release reporting clears a stale modifier before encoding", () => {
  const input = inputHarness(7);
  const shift = { shiftKey: true };
  input.key("handleKeyDown", "Shift", "ShiftLeft", shift);
  input.key("handleKeyDown", "ArrowLeft", "ArrowLeft", shift);
  input.key("handleKeyUp", "ArrowLeft", "ArrowLeft");
  expect(input.sent.at(-1)).toBe("\x1b[1;1:3D");
});

test("Windows' two releases of a chord pressed mid-syllable report one release (#748)", () => {
  const input = inputHarness(7);
  const ctrl = { ctrlKey: true };
  input.key("handleKeyDown", "d", "KeyD", ctrl);
  input.key("handleKeyUp", "Process", "KeyD", ctrl);
  input.key("handleKeyUp", "d", "KeyD", ctrl);
  expect(input.sent).toEqual(["\x1b[100;5u", "\x1b[100;5:3u"]);
});

test("a held AltGr chord is still left to native text input", () => {
  const input = inputHarness();
  input.key("handleKeyDown", "AltGraph", "AltRight", { ctrlKey: true, altKey: true });
  input.key("handleKeyDown", "@", "KeyQ", { ctrlKey: true, altKey: true });
  expect(input.sent).toEqual([]);
});
