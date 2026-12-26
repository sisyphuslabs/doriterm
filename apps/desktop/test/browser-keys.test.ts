import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import {
  EDITING_SCRIPT,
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

const evalEditing = (activeElement: unknown): unknown =>
  runInNewContext(EDITING_SCRIPT, { document: { activeElement } });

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

  test("EDITING_SCRIPT detects light DOM and nested Shadow DOM text fields without looping forever", () => {
    expect(evalEditing(null)).toBe(false);
    expect(evalEditing({ tagName: "DIV", isContentEditable: false })).toBe(false);
    expect(evalEditing({ tagName: "INPUT", type: "checkbox", isContentEditable: false })).toBe(false);
    expect(evalEditing({ tagName: "INPUT", type: "text", isContentEditable: false })).toBe(true);
    expect(evalEditing({ tagName: "TEXTAREA", isContentEditable: false })).toBe(true);
    expect(evalEditing({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(evalEditing({ tagName: "IFRAME", isContentEditable: false })).toBe(true);
    expect(evalEditing({ tagName: "SELECT", isContentEditable: false })).toBe(true);

    // Single-level open Shadow DOM (e.g. GitHub / YouTube / Reddit web component input).
    expect(
      evalEditing({
        tagName: "REDDIT-SEARCH-LARGE",
        isContentEditable: false,
        shadowRoot: { activeElement: { tagName: "INPUT", type: "search", isContentEditable: false } },
      }),
    ).toBe(true);

    // Multi-level nested open Shadow DOM reaching a textarea or contenteditable editor.
    expect(
      evalEditing({
        tagName: "OUTER-HOST",
        isContentEditable: false,
        shadowRoot: {
          activeElement: {
            tagName: "INNER-HOST",
            isContentEditable: false,
            shadowRoot: { activeElement: { tagName: "TEXTAREA", isContentEditable: false } },
          },
        },
      }),
    ).toBe(true);
    expect(
      evalEditing({
        tagName: "OUTER-HOST",
        isContentEditable: false,
        shadowRoot: {
          activeElement: {
            tagName: "INNER-HOST",
            isContentEditable: false,
            shadowRoot: { activeElement: { tagName: "DIV", isContentEditable: true } },
          },
        },
      }),
    ).toBe(true);

    // Shadow DOM hosting a non-editing control still allows back/forward navigation.
    expect(
      evalEditing({
        tagName: "CUSTOM-BUTTON",
        isContentEditable: false,
        shadowRoot: { activeElement: { tagName: "BUTTON", isContentEditable: false } },
      }),
    ).toBe(false);
    expect(
      evalEditing({
        tagName: "CUSTOM-SUBMIT",
        isContentEditable: false,
        shadowRoot: { activeElement: { tagName: "INPUT", type: "submit", isContentEditable: false } },
      }),
    ).toBe(false);

    // Open shadow root with null activeElement falls back to the host itself; closed shadowRoot is null.
    expect(
      evalEditing({
        tagName: "EDITABLE-HOST",
        isContentEditable: true,
        shadowRoot: { activeElement: null },
      }),
    ).toBe(true);
    expect(evalEditing({ tagName: "CLOSED-HOST", isContentEditable: false, shadowRoot: null })).toBe(false);

    // Self-referential or deeply nested shadow roots terminate safely.
    const cyclic: Record<string, unknown> = { tagName: "CYCLIC-HOST", isContentEditable: false };
    cyclic["shadowRoot"] = { activeElement: cyclic };
    expect(evalEditing(cyclic)).toBe(false);

    let deep: Record<string, unknown> = { tagName: "INPUT", type: "text", isContentEditable: false };
    for (let i = 0; i < 40; i += 1) {
      deep = { tagName: "WRAPPER-HOST", isContentEditable: false, shadowRoot: { activeElement: deep } };
    }
    expect(evalEditing(deep)).toBe(false);
  });
});
