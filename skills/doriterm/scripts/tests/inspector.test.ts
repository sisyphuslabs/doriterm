import { expect, test } from "bun:test";
import { inspectorApi, relativePath } from "../src/inspector.ts";
import { docsCore } from "./support/docs-core.ts";
import { space } from "./support/fake-core.ts";

const window = () =>
  docsCore({ spaces: [{ ...space("sp1", "site"), folder: "/srv/site" }, space("sp2", "notes")] });

test("show opens a space's inspector on a tab, hide closes it, and state reads both", async () => {
  const core = window();
  const api = inspectorApi(core.rpc);
  expect(await api.inspector.state()).toMatchObject({
    address: "local/sp1/inspector",
    open: false,
    tab: "files",
  });
  expect(await api.inspector.show({ tab: "changes" })).toMatchObject({
    open: true,
    tab: "changes",
    written: true,
  });
  expect(await api.inspector.show({ tab: "changes" })).toMatchObject({ written: false });
  expect(await api.inspector.hide()).toMatchObject({ open: false, tab: "changes" });
  expect(core.ui()).toEqual({ inspector: { sp1: { open: false, tab: "changes" } } });
});

test("expand, collapse, select and filter keep Files paths relative to the space's folder", async () => {
  const api = inspectorApi(window().rpc);
  await api.files.expand(["src", "/srv/site/docs"]);
  expect((await api.files.expand("src")).written).toBe(false);
  await api.files.collapse("docs");
  await api.files.select(["/srv/site/src/main.ts", "src/main.ts"]);
  const filtered = await api.files.filter("main");
  expect(filtered.files).toEqual({
    folder: "/srv/site",
    expanded: ["src"],
    selected: ["src/main.ts"],
    filter: "main",
  });
  expect((await api.files.filter("")).files.filter).toBeUndefined();
});

test("reveal opens the inspector on Files, every folder above the file, and selects it", async () => {
  const api = inspectorApi(window().rpc);
  await api.inspector.show({ tab: "changes" });
  const shown = await api.files.reveal("/srv/site/src/views/home.tsx");
  expect(shown).toMatchObject({ open: true, tab: "files" });
  expect(shown.files).toMatchObject({
    expanded: ["src", "src/views"],
    selected: ["src/views/home.tsx"],
  });
});

test("a write made by another client meanwhile is kept, and the edit is made again on top of it", async () => {
  const core = window();
  const api = inspectorApi(core.rpc);
  await api.inspector.show();
  core.raceWith((value) => ({ ...value, holds: { "local/tb/p": { kind: "human" } } }));
  await api.files.expand("src");
  expect(core.ui()).toEqual({
    inspector: {
      sp1: {
        open: true,
        tab: "files",
        files: { folder: "/srv/site", expanded: ["src"], selected: [] },
      },
    },
    holds: { "local/tb/p": { kind: "human" } },
  });
});

test("a space by name, a folder given for a space that has none, and paths outside it refused", async () => {
  const api = inspectorApi(window().rpc);
  await expect(api.files.state({ space: "notes" })).rejects.toMatchObject({ code: "usage" });
  expect(
    (await api.files.expand("a", { space: "notes", folder: "/home/me/notes" })).files.expanded,
  ).toEqual(["a"]);
  expect(() => relativePath("/srv/site", "/etc/passwd")).toThrow("not under");
  expect(() => relativePath("/srv/site", "../x")).toThrow("not under");
  await expect(api.inspector.state({ space: "nope" })).rejects.toMatchObject({ code: "usage" });
});

test("Files keeps the folder last open on each machine, as the app does", async () => {
  const core = window();
  const api = inspectorApi(core.rpc);
  const places = { "": "/srv/other", box: "/srv/box" };
  await core.rpc("doc.set", {
    name: "doriterm.ui",
    version: 0,
    value: { inspector: { sp1: { files: { folder: "/srv/box", on: "box", places } } } },
  });

  await api.files.expand("src");

  expect(core.ui()).toMatchObject({
    inspector: {
      sp1: { files: { folder: "/srv/site", places: { "": "/srv/site", box: "/srv/box" } } },
    },
  });
  expect(JSON.stringify(core.ui())).not.toContain('"on"');
});

test("reveal is shown whatever folder the terminal in view has: it is saved as a visited folder", async () => {
  const core = window();

  await inspectorApi(core.rpc).files.reveal("src/main.ts");

  expect(core.ui()).toMatchObject({
    inspector: { sp1: { files: { places: { "": "/srv/site" }, selected: ["src/main.ts"] } } },
  });
});

test("a tree open on another machine is not read as this folder's", async () => {
  const core = window();
  await core.rpc("doc.set", {
    name: "doriterm.ui",
    version: 0,
    value: { inspector: { sp1: { files: { folder: "/srv/site", on: "box", expanded: ["x"] } } } },
  });

  expect((await inspectorApi(core.rpc).files.state()).files.expanded).toEqual([]);
});

test.each([
  ["./src", "src"],
  ["src//lib/", "src/lib"],
  ["/srv/site/./src", "src"],
  ["/srv/site//src", "src"],
])("the path %s is kept as the app names it", (given, kept) => {
  expect(relativePath("/srv/site", given)).toBe(kept);
});

test.each(["", ".", "/srv/site", "/srv/site/"])(
  "%p names the folder itself, no entry of it",
  (path) => {
    expect(() => relativePath("/srv/site", path)).toThrow("is the folder itself");
  },
);

test("a space's id is enough, and a name two spaces have is refused", async () => {
  const twins = docsCore({
    spaces: [
      { ...space("sp1", "Work"), folder: "/srv/a" },
      { ...space("sp2", "Work"), folder: "/srv/b" },
    ],
  });
  const { files } = inspectorApi(twins.rpc);

  expect((await files.state({ space: "sp2" })).files.folder).toBe("/srv/b");
  await expect(files.state({ space: "Work" })).rejects.toMatchObject({ code: "ambiguous" });
});
