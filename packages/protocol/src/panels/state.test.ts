import { describe, expect, test } from "bun:test";
import { panelKindOfMod, viewerAsOfMod } from "./kinds.ts";
import {
  readBrowserState,
  readChangesState,
  readFilesState,
  readViewerState,
  statusOf,
  type ChangeStatus,
} from "./state.ts";

const PORCELAIN: readonly (readonly [string, ChangeStatus])[] = [
  ["??", "?"],
  ["UU", "U"],
  ["AA", "U"],
  ["DD", "U"],
  ["R ", "R"],
  ["A ", "A"],
  [" D", "D"],
  [" M", "M"],
  ["MM", "M"],
];

describe("statusOf", () => {
  test.each(PORCELAIN)("porcelain %p reads as %p", (code, status) => {
    expect(statusOf(code)).toBe(status);
  });
});

describe("panel kinds", () => {
  test("shipped mods keep their kinds and unknown mods are no panel", () => {
    expect(panelKindOfMod("doriterm.devices")).toBe("devices");
    expect(panelKindOfMod("doriterm.pdf")).toBe("viewer");
    expect(viewerAsOfMod("doriterm.image")).toBe("image");
    expect(panelKindOfMod("files")).toBeNull();
    expect(panelKindOfMod("doriterm.future")).toBeNull();
  });
});

describe("panel state readers", () => {
  test("a missing or mistyped required field makes the state unreadable", () => {
    expect(readFilesState({ expanded: ["src"] })).toBeNull();
    expect(readViewerState({ path: 3 })).toBeNull();
    expect(readBrowserState({ url: "file:///etc/passwd" })).toBeNull();
    expect(readChangesState(null)).toBeNull();
  });

  test("a mistyped optional field reads as absent and the rest is kept", () => {
    expect(
      readViewerState({ path: "~/a.pdf", on: "build-box", page: 0, zoom: "huge", wrap: "yes", rotate: 45 }),
    ).toEqual({ path: "~/a.pdf", on: "build-box" });
    expect(readFilesState({ folder: "~/w", expanded: ["src", 4], filter: "dep" })).toEqual({
      folder: "~/w",
      filter: "dep",
    });
  });

  test("valid optional fields are read", () => {
    expect(readViewerState({ path: "/a.pdf", zoom: "fit", page: 3, scroll: { line: 12 }, rotate: 90 })).toEqual({
      path: "/a.pdf",
      zoom: "fit",
      page: 3,
      scroll: { line: 12 },
      rotate: 90,
    });
    expect(readViewerState({ path: "/a.ts", wrap: true, find: "deploy" })).toEqual({
      path: "/a.ts",
      wrap: true,
      find: "deploy",
    });
    expect(readViewerState({ path: "/a.ts", find: "" })).toEqual({ path: "/a.ts" });
    expect(readChangesState({ folder: "~/w", mode: "split", draft: "" })).toEqual({
      folder: "~/w",
      mode: "split",
      draft: "",
    });
    expect(readBrowserState({ url: "http://localhost:5173", via: "build-box", zoom: 1.25 })).toEqual({
      url: "http://localhost:5173",
      via: "build-box",
      zoom: 1.25,
    });
  });
});

test("a viewer keeps the root and change mark Files opened it with, and drops a bad mark", () => {
  expect(readViewerState({ path: "/w/src/a.ts", root: "/w", git: "M", on: "build-box" })).toEqual({
    path: "/w/src/a.ts",
    root: "/w",
    git: "M",
    on: "build-box",
  });
  expect(readViewerState({ path: "/w/a.ts", git: "X" })).toEqual({ path: "/w/a.ts" });
});

describe("readFilesState places (#3421)", () => {
  test("reads a valid places map including the empty-string local key, and reads empty on as absent", () => {
    expect(
      readFilesState({
        folder: "~/src",
        on: "",
        places: { "": "~/src", "build-box": "/srv/app" },
      }),
    ).toEqual({
      folder: "~/src",
      places: { "": "~/src", "build-box": "/srv/app" },
    });
    expect(readFilesState({ folder: "/w", places: {} })).toEqual({ folder: "/w", places: {} });
  });

  test("reads malformed places as absent while keeping the rest of FilesState", () => {
    expect(readFilesState({ folder: "~/w", on: "box", places: "bad" })).toEqual({ folder: "~/w", on: "box" });
    expect(readFilesState({ folder: "~/w", places: ["~/a"] })).toEqual({ folder: "~/w" });
    expect(readFilesState({ folder: "~/w", places: null })).toEqual({ folder: "~/w" });
    expect(readFilesState({ folder: "~/w", places: { "": "~/a", box: 42 } })).toEqual({ folder: "~/w" });
    expect(readFilesState({ folder: "~/w", places: { "": "" } })).toEqual({ folder: "~/w" });
  });
});
