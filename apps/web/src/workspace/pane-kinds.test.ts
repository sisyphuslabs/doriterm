import { expect, test } from "bun:test";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { paneKindOf } from "./pane-kinds.tsx";
import { samePanelTarget } from "./layout-model.ts";

test("a doriterm.files block with a folder is drawn as Files, titled by its folder; without one it is unknown (#3394)", () => {
  const kind = paneKindOf(PANEL_MODS.files, { folder: "/w/api" });
  expect(kind.id).toBe("files");
  expect(kind.title(PANEL_MODS.files, { folder: "/w/api/" })).toBe("api");
  expect(paneKindOf(PANEL_MODS.files, null).id).toBe("unknown");
  expect(paneKindOf(PANEL_MODS.files, { folder: 3 }).id).toBe("unknown");
});

test("Files of two folders are two targets; the same folder on the same machine is one", () => {
  expect(samePanelTarget({ folder: "/w/a" }, { folder: "/w/a" })).toBe(true);
  expect(samePanelTarget({ folder: "/w/a" }, { folder: "/w/b" })).toBe(false);
  expect(samePanelTarget({ folder: "/w/a", on: "box" }, { folder: "/w/a" })).toBe(false);
});
