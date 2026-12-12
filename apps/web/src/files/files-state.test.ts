import { describe, expect, test } from "bun:test";
import { LOCAL_MACHINE, readFilesState, type FilesState } from "@doriface/protocol/panels";
import {
  navigateFolderState,
  resolveInspectorFiles,
  sameFilesState,
  switchMachineState,
  updateFilterState,
  updateTreeState,
  viewerOpenProps,
} from "./files-state.ts";

describe("multi-machine FilesState transitions (#3421)", () => {
  test("prototype-shaped machine names are ordinary own place keys", () => {
    for (const machine of ["constructor", "__proto__", "toString"]) {
      const switched = switchMachineState({ folder: "/local" }, machine);
      expect(switched.folder).toBe("~");
      expect(Object.hasOwn(switched.places ?? {}, machine)).toBe(true);
      const navigated = navigateFolderState(switched, "/remote");
      const local = switchMachineState(navigated, null);
      expect(switchMachineState(local, machine).folder).toBe("/remote");
    }
  });

  test("switching machines remembers the old folder, restores the next machine's place or ~, and resets tree state", () => {
    const start: FilesState = {
      folder: "/work/app",
      expanded: ["src"],
      selected: ["src/index.ts"],
      filter: "idx",
    };

    const onBox = switchMachineState(start, "build-box");
    expect(onBox).toEqual({
      on: "build-box",
      folder: "~",
      places: { "": "/work/app", "build-box": "~" },
    });

    const boxSub = navigateFolderState(onBox, "~/repo/src");
    expect(boxSub).toEqual({
      on: "build-box",
      folder: "~/repo/src",
      places: { "": "/work/app", "build-box": "~/repo/src" },
    });

    const backLocal = switchMachineState(boxSub, null);
    expect(backLocal).toEqual({
      folder: "/work/app",
      places: { "": "/work/app", "build-box": "~/repo/src" },
    });

    const backBox = switchMachineState(backLocal, "build-box");
    expect(backBox).toEqual({
      on: "build-box",
      folder: "~/repo/src",
      places: { "": "/work/app", "build-box": "~/repo/src" },
    });
  });

  test("navigation updates places, resets expanded/filter, and optionally selects the folder just left", () => {
    const current: FilesState = {
      on: "build-box",
      folder: "/srv/app/src",
      expanded: ["lib"],
      selected: ["lib/a.ts"],
      filter: "a",
      places: { "": "/local", "build-box": "/srv/app/src" },
    };

    expect(navigateFolderState(current, "/srv/app", ["src"])).toEqual({
      on: "build-box",
      folder: "/srv/app",
      selected: ["src"],
      places: { "": "/local", "build-box": "/srv/app" },
    });
  });

  test("subsequent tree and filter writes preserve places without dropping them", () => {
    const navigated = navigateFolderState({ folder: "/a" }, "/a/sub");
    const expanded = updateTreeState(navigated, { expanded: ["nested"] });
    expect(expanded.places).toEqual({ "": "/a/sub" });
    expect(expanded.expanded).toEqual(["nested"]);

    const filtered = updateFilterState(expanded, "main");
    expect(filtered).toEqual({
      folder: "/a/sub",
      places: { "": "/a/sub" },
      expanded: ["nested"],
      filter: "main",
    });

    const cleared = updateFilterState(filtered, "");
    expect(cleared).toEqual({
      folder: "/a/sub",
      places: { "": "/a/sub" },
      expanded: ["nested"],
    });
    expect("filter" in cleared).toBe(false);
  });

  test("pane prop merge clearing remote on with empty string round-trips through readFilesState and sameFilesState", () => {
    const beforeBlock = { folder: "~/repo", on: "build-box", expanded: ["src"], selected: ["a.ts"], filter: "a" };
    const backLocal = switchMachineState(
      { folder: "~/repo", on: "build-box", places: { "": "/local", "build-box": "~/repo" } },
      null,
    );
    const mergedBlock = { ...beforeBlock, on: "", expanded: [], selected: [], filter: "", ...backLocal };
    const parsed = readFilesState(mergedBlock);
    expect(parsed).toEqual({
      folder: "/local",
      expanded: [],
      selected: [],
      places: { "": "/local", "build-box": "~/repo" },
    });
    expect(parsed !== null && sameFilesState(backLocal, parsed)).toBe(true);
  });

  test("viewerOpenProps writes explicit empty on for local opens and machine name for remote opens", () => {
    expect(viewerOpenProps("/work", "src/a.ts", null, "M")).toEqual({
      path: "/work/src/a.ts",
      root: "/work",
      on: "",
      git: "M",
    });
    expect(viewerOpenProps("~/repo", "README.md", "build-box")).toEqual({
      path: "~/repo/README.md",
      root: "~/repo",
      on: "build-box",
    });
    expect(viewerOpenProps("/", "etc/hosts", null)).toEqual({
      path: "/etc/hosts",
      root: "/",
      on: "",
    });
  });

  test("resolveInspectorFiles follows focused terminal initially, then persists explicit navigation or machine switch", () => {
    // Initial open with no saved state: uses focused terminal folder and machine.
    expect(resolveInspectorFiles("/proj/a", LOCAL_MACHINE, undefined)).toEqual({
      folder: "/proj/a",
      on: null,
      saved: undefined,
    });

    // Only expanded/filtered on focused terminal (no places): still follows terminal cd to /proj/b.
    const onlyExpanded: FilesState = { folder: "/proj/a", expanded: ["src"] };
    expect(resolveInspectorFiles("/proj/a", LOCAL_MACHINE, onlyExpanded)).toEqual({
      folder: "/proj/a",
      on: null,
      saved: onlyExpanded,
    });
    expect(resolveInspectorFiles("/proj/b", LOCAL_MACHINE, onlyExpanded)).toEqual({
      folder: "/proj/b",
      on: null,
      saved: undefined,
    });

    // After explicit navigation (places present): saved wins even if terminal cd's elsewhere.
    const navigated: FilesState = { folder: "/custom", places: { "": "/custom" } };
    expect(resolveInspectorFiles("/proj/b", LOCAL_MACHINE, navigated)).toEqual({
      folder: "/custom",
      on: null,
      saved: navigated,
    });

    // After switching to a remote machine (or back to local from a remote space): saved wins over context.machine.
    const switchedToLocal: FilesState = { folder: "/local/dir", places: { "": "/local/dir", "build-box": "/srv" } };
    expect(resolveInspectorFiles("/srv/other", "build-box", switchedToLocal)).toEqual({
      folder: "/local/dir",
      on: null,
      saved: switchedToLocal,
    });
  });
});
