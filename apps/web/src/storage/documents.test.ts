import { expect, test } from "bun:test";
import { TerminalConfigStore } from "../ghostty/config-store.ts";
import { addPack } from "../keybar/operations.ts";
import { KeyBarStore } from "../keybar/store.ts";
import { KeymapStore } from "../keys/keymap-store.ts";
import { memoryStore } from "./idb.ts";

test("two windows that each change the keymap keep both bindings", async () => {
  const storage = memoryStore();
  const [first, second] = [new KeymapStore(storage), new KeymapStore(storage)];
  await Promise.all([first.loaded, second.loaded]);
  await first.update((current) => new Map([...current, ["ctrl+alt+x", "tab.close"]]));
  await second.update((current) => new Map([...current, ["ctrl+alt+y", "tab.new"]]));
  const next = new KeymapStore(storage);
  await next.loaded;
  expect([...next.overrides]).toEqual([
    ["ctrl+alt+x", "tab.close"],
    ["ctrl+alt+y", "tab.new"],
  ]);
  expect(second.overrides).toEqual(next.overrides);
});

test("two windows that each change the terminal config keep both settings", async () => {
  const storage = memoryStore();
  const [first, second] = [new TerminalConfigStore(storage), new TerminalConfigStore(storage)];
  await Promise.all([first.loaded, second.loaded]);
  await first.update((current) => new Map([...current, ["cursor-style", ["bar"]]]));
  await second.update((current) => new Map([...current, ["font-size", ["20"]]]));
  const next = new TerminalConfigStore(storage);
  await next.loaded;
  expect([...next.config.keys()]).toEqual(["cursor-style", "font-size"]);
});

test("two windows that each add a pack to the keys bar keep both", async () => {
  const storage = memoryStore();
  const [first, second] = [new KeyBarStore(storage), new KeyBarStore(storage)];
  await Promise.all([first.loaded, second.loaded]);
  await first.update((current) => addPack(current, "tmux"));
  await second.update((current) => addPack(current, "navigation"));
  const next = new KeyBarStore(storage);
  await next.loaded;
  expect(next.settings.packs).toEqual(["tmux", "navigation"]);
});
