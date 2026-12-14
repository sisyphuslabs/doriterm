import { describe, expect, test } from "bun:test";
import {
  isCommandChord,
  pageKeyStep,
  parseBrowserCommand,
  parseKeyChords,
  type KeyChord,
} from "../src/shared/browser.ts";

const chord = (code: string, mods: Partial<Omit<KeyChord, "code">> = {}): KeyChord => ({
  code,
  control: mods.control === true,
  alt: mods.alt === true,
  shift: mods.shift === true,
  meta: mods.meta === true,
});

describe("a key pressed inside a browser pane's page (#3449)", () => {
  test("a key the app takes goes to the app; any other stays with the page", () => {
    expect(pageKeyStep(chord("KeyL", { meta: true }), true, false)).toBe("app");
    expect(pageKeyStep(chord("KeyL", { control: true }), true, false)).toBe("app");
    expect(pageKeyStep(chord("F5"), true, false)).toBe("app");
    expect(pageKeyStep(chord("KeyC", { meta: true }), false, false)).toBe("page");
    expect(pageKeyStep(chord("KeyV", { control: true }), false, false)).toBe("page");
  });

  test("Escape stops a loading page and is still the page's; idle, it is only the page's", () => {
    expect(pageKeyStep(chord("Escape"), false, true)).toBe("stop");
    expect(pageKeyStep(chord("Escape"), false, false)).toBe("page");
    expect(pageKeyStep(chord("Escape", { shift: true }), false, true)).toBe("page");
  });

  test("Cmd+Left/Right ask the page whether a text field holds the caret first", () => {
    expect(pageKeyStep(chord("ArrowLeft", { meta: true }), true, false)).toBe("ask");
    expect(pageKeyStep(chord("ArrowRight", { meta: true }), true, false)).toBe("ask");
    expect(pageKeyStep(chord("ArrowLeft", { alt: true }), true, false)).toBe("app");
  });

  test("function keys are command chords; typing never is", () => {
    expect(isCommandChord(chord("F6"))).toBe(true);
    expect(isCommandChord(chord("F3", { shift: true }))).toBe(true);
    expect(isCommandChord(chord("KeyL"))).toBe(false);
    expect(isCommandChord(chord("KeyL", { shift: true }))).toBe(false);
    expect(parseKeyChords([chord("F5"), chord("KeyL", { alt: true })])).toHaveLength(2);
    expect(parseKeyChords([chord("KeyA")])).toBeNull();
  });

  test("the page's commands for the browser keys are parsed, never trusted", () => {
    expect(parseBrowserCommand({ kind: "hard-reload" })).toEqual({ kind: "hard-reload" });
    expect(parseBrowserCommand({ kind: "find-stop" })).toEqual({ kind: "find-stop" });
    expect(parseBrowserCommand({ kind: "find", text: "spec", forward: false, next: true })).toEqual({
      kind: "find",
      text: "spec",
      forward: false,
      next: true,
    });
    expect(parseBrowserCommand({ kind: "find", text: "x".repeat(1001), forward: true, next: false })).toBeNull();
    expect(parseBrowserCommand({ kind: "find", text: "a", forward: "yes", next: false })).toBeNull();
    expect(parseBrowserCommand({ kind: "focus", on: "page" })).toEqual({ kind: "focus", on: "page" });
    expect(parseBrowserCommand({ kind: "focus", on: "elsewhere" })).toBeNull();
  });
});
