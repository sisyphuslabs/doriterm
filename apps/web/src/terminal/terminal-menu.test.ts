import { describe, expect, test } from "bun:test";
import { resolveKeymap } from "../keys/keymap.ts";
import type { Platform } from "../keys/trigger.ts";
import { rightClickGoesTo, terminalMenuEntries, type TerminalMenuEntry } from "./terminal-menu.ts";

const entries = (platform: Platform, selection = "", readOnly = false, overrides = new Map<string, string | null>()) =>
  terminalMenuEntries({ selection, readOnly, platform, keymap: resolveKeymap(platform, overrides) });

const labels = (list: readonly TerminalMenuEntry[]): string[] =>
  list.map((entry) => (entry.kind === "separator" ? "-" : entry.label));

const item = (list: readonly TerminalMenuEntry[], action: string) =>
  list.find((entry) => entry.kind === "item" && entry.action === action);

describe("the terminal's right-click menu", () => {
  test("lists the clipboard, find and clear, then the pane's actions, in that order", () => {
    expect(labels(entries("mac"))).toEqual([
      "Copy",
      "Paste",
      "Select all",
      "-",
      "Find…",
      "Clear screen",
      "-",
      "Split right",
      "Split down",
      "-",
      "New tab",
      "Close pane",
    ]);
  });

  test("Copy is enabled only while text is selected", () => {
    expect(item(entries("mac"), "terminal.copy")).toMatchObject({ enabled: false });
    expect(item(entries("mac", "ls -la"), "terminal.copy")).toMatchObject({ enabled: true });
    expect(item(entries("mac"), "terminal.paste")).toMatchObject({ enabled: true });
  });

  test("shows each action's shortcut as this platform binds it: Cmd on a Mac, Ctrl+Shift elsewhere", () => {
    expect(item(entries("mac"), "terminal.copy")).toMatchObject({ keys: ["⌘", "C"] });
    expect(item(entries("mac"), "terminal.paste")).toMatchObject({ keys: ["⌘", "V"] });
    expect(item(entries("other"), "terminal.copy")).toMatchObject({ keys: ["Ctrl", "Shift", "C"] });
    expect(item(entries("other"), "terminal.paste")).toMatchObject({ keys: ["Ctrl", "Shift", "V"] });
    expect(item(entries("other"), "terminal.search")).toMatchObject({ keys: ["Ctrl", "Shift", "F"] });
  });

  test("a rebind shows its new key, and an unbound action shows none", () => {
    const rebound = entries(
      "other",
      "",
      false,
      new Map([
        ["ctrl+alt+f", "terminal.search"],
        ["ctrl+shift+f", null],
      ]),
    );
    expect(item(rebound, "terminal.search")).toMatchObject({ keys: ["Ctrl", "Alt", "F"] });
    const unbound = entries(
      "other",
      "",
      false,
      new Map([
        ["ctrl+shift+c", null],
        ["ctrl+insert", null],
      ]),
    );
    expect(item(unbound, "terminal.copy")).not.toHaveProperty("keys");
  });

  test("a terminal browsed read-only offers nothing that writes to the program", () => {
    const actions = entries("mac", "x", true).flatMap((entry) => (entry.kind === "item" ? [entry.action] : []));
    expect(actions).not.toContain("terminal.paste");
    expect(actions).not.toContain("terminal.clear");
    expect(actions).toContain("terminal.copy");
  });
});

describe("where a right-click goes", () => {
  test("a shell that tracks no mouse opens the menu", () => {
    expect(rightClickGoesTo({ shiftKey: false, pointerType: "mouse" }, 0, false)).toBe("menu");
    expect(rightClickGoesTo({ shiftKey: false }, 0, false)).toBe("menu");
  });

  test("a program that tracks the mouse (tmux, vim, htop) gets the press; Shift opens the menu anyway", () => {
    for (const tracking of [1000, 1002, 1003]) {
      expect(rightClickGoesTo({ shiftKey: false, pointerType: "mouse" }, tracking, false)).toBe("program");
      expect(rightClickGoesTo({ shiftKey: true, pointerType: "mouse" }, tracking, false)).toBe("menu");
    }
  });

  test("a terminal browsed read-only sends the program nothing, so its menu always opens", () => {
    expect(rightClickGoesTo({ shiftKey: false, pointerType: "mouse" }, 1003, true)).toBe("menu");
  });

  test("a held finger stays the long-press selection's", () => {
    expect(rightClickGoesTo({ shiftKey: false, pointerType: "touch" }, 0, false)).toBe("touch");
    expect(rightClickGoesTo({ shiftKey: true, pointerType: "touch" }, 1000, false)).toBe("touch");
  });
});
