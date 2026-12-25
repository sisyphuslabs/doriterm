import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coreStateDirOf, isWithin, namesRemoteState, type Place } from "./private-paths.ts";

test("herdr-core's state folder is found as it finds it: XDG_STATE_HOME first, then the system's own place", () => {
  const me = "C:\\Users\\me";
  expect([
    coreStateDirOf("linux", {}, "/home/me"),
    coreStateDirOf("darwin", { XDG_STATE_HOME: "" }, "/Users/me"),
    coreStateDirOf("linux", { XDG_STATE_HOME: "/srv/state" }, "/home/me"),
    coreStateDirOf("win32", { LOCALAPPDATA: "D:\\Local", USERPROFILE: me }, me),
    coreStateDirOf("win32", { USERPROFILE: me }, "C:\\other"),
    coreStateDirOf("win32", {}, me),
    coreStateDirOf("win32", { XDG_STATE_HOME: "D:\\state", LOCALAPPDATA: "D:\\Local" }, me),
  ]).toEqual([
    "/home/me/.local/state/herdr-core",
    "/Users/me/.local/state/herdr-core",
    "/srv/state/herdr-core",
    "D:\\Local\\herdr-core",
    "C:\\Users\\me\\AppData\\Local\\herdr-core",
    "C:\\Users\\me\\AppData\\Local\\herdr-core",
    "D:\\state\\herdr-core",
  ]);
});

const WINDOWS: Place = { platform: "win32", home: "C:\\Users\\me", cwd: "C:\\Users\\me\\work" };
const DIRS = ["C:\\Users\\me\\.local\\state\\doriface-host", "C:\\Users\\me\\AppData\\Local\\herdr-core"];

test.each([
  "C:\\Users\\me\\.local\\state\\doriface-host\\host-key.json",
  "C:/Users/me/AppData/Local/herdr-core/main/docs.json",
  "c:\\users\\ME\\appdata\\LOCAL\\Herdr-Core\\main\\docs.json.bad",
  "C:\\Users\\me\\AppData\\Local\\herdr-core",
  "~\\AppData\\Local\\herdr-core\\main\\docs.json",
  "~/.local/state/doriface-host/devices.json",
  "..\\AppData\\Local\\herdr-core\\main\\docs.json",
  "C:\\Users\\me\\AppData\\Local\\herdr-core.\\main \\docs.json",
  "\\\\?\\C:\\Users\\me\\AppData\\Local\\herdr-core\\main\\docs.json",
  "C:\\Users\\me\\.local\\state\\doriface-host::$INDEX_ALLOCATION\\host-key.json",
  "C:\\Users\\me\\.local\\state\\doriface-host\\host-key.json::$DATA",
])("on Windows a state folder is private in every spelling: %s", (path) => {
  expect(isWithin(path, DIRS, WINDOWS)).toBe(true);
});

test("on Windows the folders beside it are not private", () => {
  for (const path of [
    "C:\\Users\\me\\AppData\\Local\\herdr-core-notes\\a.txt",
    "notes.txt",
    "~\\AppData\\Local\\Temp\\a.txt",
  ])
    expect([path, isWithin(path, DIRS, WINDOWS)]).toEqual([path, false]);
});

test("a link into a state folder is private, for a file that is not there yet too", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-private-")));
  const state = join(root, "state");
  mkdirSync(join(state, "main"), { recursive: true });
  writeFileSync(join(state, "main", "docs.json"), "{}");
  symlinkSync(state, join(root, "link"));
  const place: Place = { platform: process.platform, home: root, cwd: root };
  for (const path of ["link/main/docs.json", "link/main/new.json", "~/link", join(root, "link", "new", "file")])
    expect([path, isWithin(path, [state], place)]).toEqual([path, true]);
  // The state folder itself may be named through a link.
  expect(isWithin(join(state, "main"), [join(root, "link")], place)).toBe(true);
  expect(isWithin("elsewhere/new.json", [state], place)).toBe(false);
});

/** Whether this path opens the folder's file here: the system's own word, by which each path is judged. */
const opens = (path: string): boolean => {
  try {
    return readFileSync(path, "utf8") === "OWN";
  } catch {
    return false;
  }
};

describe("a path leads where the system takes it", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-follow-")));
  const own = join(root, "data", "own");
  const place: Place = { platform: process.platform, home: root, cwd: root };
  const judge = (path: string, dirs = [own]) => isWithin(path, dirs, place);
  for (const dir of [own, join(root, "data", "share", "deep"), join(root, "project", "src")])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(own, "key"), "OWN");
  writeFileSync(join(root, "project", "notes.txt"), "notes");
  symlinkSync(join(root, "data", "share", "deep"), join(root, "a"), "junction");
  symlinkSync(join(root, "project"), join(root, "work"), "junction");
  symlinkSync(own, join(root, "in"), "junction");

  test("every path the system opens the folder's file by is private", () => {
    const paths = [
      "data/own/key",
      "in/key",
      "a/../../own/key",
      "in/../own/key",
      "work/../data/own/key",
      "work/notes.txt",
    ];
    const found = paths.filter((path) => opens(`${root}/${path}`));
    expect(found).toContain("in/key");
    expect(found).not.toContain("work/notes.txt");
    // Windows takes a .. out before it follows a link, so there one of them leads elsewhere.
    if (process.platform !== "win32") expect(found).toHaveLength(5);
    expect(found.filter((path) => !judge(path))).toEqual([]);
    expect(judge("work/notes.txt")).toBe(false);
  });

  test("ordinary paths stay open: a new file, a link to an ordinary folder, a long or odd word", () => {
    for (const path of [
      "project/new.txt",
      "project/new/folder/file.txt",
      "work/new.txt",
      "work/src/../notes.txt",
      "project/../project/src",
      "~/project/notes.txt",
      "not/there/../at/all",
      "x".repeat(5_000),
      "a\0b",
    ])
      expect([path.slice(0, 40), judge(path)]).toEqual([path.slice(0, 40), false]);
  });

  test.skipIf(process.platform === "win32")("a link whose end is not there yet leads to that end", () => {
    symlinkSync(join("data", "own", "new.json"), join(root, "later"));
    symlinkSync("later", join(root, "twice"));
    symlinkSync(join("project", "new.json"), join(root, "draft"));
    const missing = join(root, "data", "missing");
    symlinkSync(join(missing, "new.json"), join(root, "early"));
    expect([judge("later"), judge("twice"), judge("draft"), judge("early", [missing])]).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  test.skipIf(process.platform === "win32")(
    "a path without an end is private, a folder this user may not read is not",
    () => {
      symlinkSync("round", join(root, "round"));
      expect(judge("round/key")).toBe(true);
      const shut = join(root, "shut");
      mkdirSync(join(shut, "inner"), { recursive: true });
      chmodSync(shut, 0o000);
      try {
        expect([judge("shut"), judge("shut/inner/file.txt")]).toEqual([false, false]);
      } finally {
        chmodSync(shut, 0o700);
      }
    },
  );
});

test("on another machine the usual places of every system count, in any spelling", () => {
  for (const path of [
    "~/.local/state/herdr-core/main/docs.json",
    ".local/state/doriface-host-work/mesh.json",
    "C:\\Users\\x\\AppData\\Local\\herdr-core\\main\\docs.json",
    "AppData/Local/Herdr-Core",
    "C:\\Users\\x\\.local\\state\\doriface-host\\host-key.json",
    "C:\\Users\\x\\AppData\\Local\\HERDR-~1\\main\\docs.json",
    "C:\\Users\\x\\AppData\\Local\\herdr-core.\\main\\docs.json",
  ])
    expect([path, namesRemoteState(path)]).toEqual([path, true]);
  for (const path of ["~/work/herdr-core/README.md", "C:\\work\\herdr-core", "/srv/state/notes.txt"])
    expect([path, namesRemoteState(path)]).toEqual([path, false]);
});
