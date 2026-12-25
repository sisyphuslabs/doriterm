import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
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

test("the host's join record is inside the state folder guarded on every system", () => {
  const cases = [
    [
      "linux",
      "/home/me",
      "/home/me/.local/state/doriface-host",
      "/home/me/.local/state/doriface-host/mesh-joins.json",
      "/home/me/.local/state/mesh-joins.json",
    ],
    [
      "darwin",
      "/Users/me",
      "/Users/me/.local/state/doriface-host",
      "/Users/me/.local/state/doriface-host/mesh-joins.json",
      "/Users/me/.local/state/mesh-joins.json",
    ],
    [
      "win32",
      "C:\\Users\\me",
      "C:\\Users\\me\\.local\\state\\doriface-host",
      "C:\\Users\\me\\.local\\state\\doriface-host\\mesh-joins.json",
      "C:\\Users\\me\\.local\\state\\mesh-joins.json",
    ],
  ] as const;
  for (const [platform, home, dir, path, outside] of cases) {
    const place = { platform, home, cwd: home };
    expect([path, isWithin(path, [dir], place)]).toEqual([path, true]);
    expect([path, namesRemoteState(path)]).toEqual([path, true]);
    expect([outside, isWithin(outside, [dir], place)]).toEqual([outside, false]);
    expect([outside, namesRemoteState(outside)]).toEqual([outside, false]);
  }
  expect(namesRemoteState("~/.local/state/doriface-host/mesh-joins.json")).toBe(true);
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

test("a path is followed as the system follows it: a link before the .. after it, and a link to nothing yet", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-follow-")));
  const state = join(root, "data", "own");
  mkdirSync(state, { recursive: true });
  mkdirSync(join(root, "data", "share", "deep"), { recursive: true });
  writeFileSync(join(state, "key"), "{}");
  symlinkSync(join(root, "data", "share", "deep"), join(root, "a"));
  symlinkSync(join("data", "own", "new.json"), join(root, "later"));
  symlinkSync("later", join(root, "twice"));
  symlinkSync("round", join(root, "round"));
  const place: Place = { platform: process.platform, home: root, cwd: root };
  const judged = (path: string) => [path, isWithin(path, [state], place)];
  for (const path of [
    "a/../../own/key",
    "~/a/../../own/new.json",
    `${root}/a/../../own`,
    "later",
    "twice",
    // It never ends, so nothing says where it leads.
    "round/key",
  ])
    expect(judged(path)).toEqual([path, true]);
  for (const path of ["a/../beside.txt", "a/new.txt", "data/../data/share", "x".repeat(5_000), "a\0b"])
    expect(judged(path)).toEqual([path, false]);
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
