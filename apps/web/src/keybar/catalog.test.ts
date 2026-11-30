import { expect, test } from "bun:test";
import { DEFAULT_KEY_IDS, PAD_KEY_ID, SPECIAL_KEYS, specialKey, specialKeysOn } from "./catalog.ts";
import { keySequence } from "../terminal/keys.ts";

const BYTES: Readonly<Record<string, string>> = {
  tab: "\t",
  esc: "\u001b",
  interrupt: "\u0003",
  shifttab: "\u001b[Z",
  "ctrl-d": "\u0004",
  "ctrl-r": "\u0012",
  "ctrl-z": "\u001a",
  enter: "\r",
  backspace: "\u007f",
  clear: "\u000c",
  left: "\u001b[D",
  up: "\u001b[A",
  down: "\u001b[B",
  right: "\u001b[C",
  home: "\u001b[H",
  end: "\u001b[F",
  pageup: "\u001b[5~",
  pagedown: "\u001b[6~",
  delete: "\u001b[3~",
  tilde: "~",
  pipe: "|",
  slash: "/",
  dash: "-",
};

const MODIFIER_IDS = ["ctrl", "cmd", "shift", "alt"];

test.each(Object.entries(BYTES))("the %p key sends %j", (id, bytes) => {
  expect(keySequence(id)).toBe(bytes);
});

test.each(MODIFIER_IDS)("the %p key is a modifier: it sends nothing and latches the next key", (id) => {
  expect(specialKey(id)).toBeDefined();
  expect(keySequence(id)).toBeUndefined();
});

test("every special key sends bytes, is one of the four modifiers, or is the arrow pad's key", () => {
  for (const entry of SPECIAL_KEYS) {
    const sends = keySequence(entry.id) !== undefined;
    expect([entry.id, sends || MODIFIER_IDS.includes(entry.id) || entry.id === PAD_KEY_ID]).toEqual([entry.id, true]);
  }
  expect(keySequence(PAD_KEY_ID)).toBeUndefined();
  expect(specialKey(PAD_KEY_ID)?.icon).toBe("pad");
});

test("each key has a label and a spoken name, and no two share an id", () => {
  const ids = SPECIAL_KEYS.map((entry) => entry.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const entry of SPECIAL_KEYS) {
    expect([entry.id, entry.label.length > 0, entry.name.length > 0]).toEqual([entry.id, true, true]);
  }
});

test("the command key is offered on a Mac host only", () => {
  expect(specialKeysOn("mac").map((entry) => entry.id)).toContain("cmd");
  expect(specialKeysOn("other").map((entry) => entry.id)).not.toContain("cmd");
});

const defaultRowOn = (host: "mac" | "other"): readonly string[] => {
  const allowed = new Set(specialKeysOn(host).map((entry) => entry.id));
  return DEFAULT_KEY_IDS.filter((id) => allowed.has(id)).map((id) => specialKey(id)?.name ?? id);
};

test("the default bar opens on the same three keys on either host: no gap where a host has no Command", () => {
  // A Mac hides nothing, so its row starts Control, Command, Shift; a Linux host has no Command key, and the next real
  // key fills its place rather than Option taking the slot.
  expect(defaultRowOn("mac").slice(0, 3)).toEqual(["Control", "Command", "Shift"]);
  expect(defaultRowOn("other").slice(0, 3)).toEqual(["Control", "Shift", "Tab"]);
});

test("the default strip is the modifiers, the arrow pad, the control chords, Alt, then the keys behind the old swipe", () => {
  expect(DEFAULT_KEY_IDS).toEqual([
    "ctrl",
    "cmd",
    "shift",
    "tab",
    "esc",
    PAD_KEY_ID,
    "shifttab",
    "interrupt",
    "ctrl-r",
    "ctrl-d",
    "ctrl-z",
    "alt",
    "tilde",
    "pipe",
    "slash",
    "dash",
  ]);
  for (const id of DEFAULT_KEY_IDS) expect([id, specialKey(id) !== undefined]).toEqual([id, true]);
  // The strip's own Return stands in for Enter, and the pad for the four arrows (both still offered in Settings).
  for (const id of ["enter", "left", "up", "down", "right"]) expect(DEFAULT_KEY_IDS).not.toContain(id);
});

test("the four arrows carry their glyph instead of a text label", () => {
  expect(specialKey("left")?.icon).toBe("left");
  expect(specialKey("up")?.icon).toBe("up");
  expect(specialKey("down")?.icon).toBe("down");
  expect(specialKey("right")?.icon).toBe("right");
  expect(specialKey("esc")?.icon).toBeNull();
});
