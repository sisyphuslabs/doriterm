import { describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { coreStateDirOf, isWithin, leadsTo, namesRemoteState, type Place } from "./private-paths.ts";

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
    ["linux", "/home/me", "/home/me/.local/state/doriface-host/mesh-joins.json"],
    ["darwin", "/Users/me", "/Users/me/.local/state/doriface-host/mesh-joins.json"],
    ["win32", "C:\\Users\\me", "C:\\Users\\me\\.local\\state\\doriface-host\\mesh-joins.json"],
  ] as const;
  for (const [platform, home, path] of cases) {
    const dir = path.slice(0, path.length - "mesh-joins.json".length - 1);
    expect([path, isWithin(path, [dir], { platform, home, cwd: home })]).toEqual([path, true]);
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
  // Without the drive, and from the drive's own folder.
  "\\Users\\me\\AppData\\Local\\herdr-core\\main\\docs.json",
  "/Users/me/.local/state/doriface-host/host-key.json",
  "C:..\\AppData\\Local\\herdr-core\\main\\docs.json",
])("on Windows a state folder is private in every spelling: %s", (path) => {
  expect(isWithin(path, DIRS, WINDOWS)).toBe(true);
});

test("on Windows the folders beside it are not private", () => {
  for (const path of [
    "C:\\Users\\me\\AppData\\Local\\herdr-core-notes\\a.txt",
    "notes.txt",
    "~\\AppData\\Local\\Temp\\a.txt",
    "\\Users\\me\\notes.txt",
    "C:notes.txt",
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
      "x".repeat(300),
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
    "a path made long by pieces that say nothing is judged by the others",
    () => {
      expect(judge(`${"./".repeat(5_000)}a/../../own/key`)).toBe(true);
      expect(judge(`in${"/".repeat(9_000)}key`)).toBe(true);
      // A write makes the missing folder first, so the .. after it leads back to where the link went.
      expect(judge("a/new/../../../own/new.json")).toBe(true);
    },
  );

  test("macOS' names that begin a path anew are private", () => {
    // Paths of a Mac, whichever system judges them here.
    const mac: Place = { platform: "darwin", home: "/Users/me", cwd: "/Users/me" };
    const judged = (path: string) => isWithin(path, ["/Users/me/own"], mac);
    for (const begin of ["/.nofollow", "/.resolve/1", "/.NoFollow"])
      expect([begin, judged(`${begin}/Users/me/own/key`)]).toEqual([begin, true]);
    expect(judged("/.nofollowed/notes.txt")).toBe(false);
  });

  test.skipIf(process.platform !== "darwin")("macOS' names for open files and file numbers are private", () => {
    for (const path of ["/dev/fd/3", "/DEV/FD/3", "/.vol/1/2"]) expect([path, judge(path)]).toEqual([path, true]);
    expect(judge("/dev/null")).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "a folder too deep to name in full is private: the system goes there by short links",
    () => {
      const chain = Array.from({ length: 2 }, () => "d".repeat(200)).join("/");
      let at = root;
      for (const step of Array.from({ length: 12 }, (_, index) => `s${index}`)) {
        mkdirSync(join(at, chain), { recursive: true });
        symlinkSync(chain, join(at, step));
        at = join(at, step);
      }
      symlinkSync(own, join(at, "end"));
      expect([opens(join(at, "end", "key")), judge(join(at, "end", "key"))]).toEqual([true, true]);
    },
  );

  test("whatever path of random links and folders the system opens the folder's file by is private", () => {
    // The same numbers in every run.
    let seed = 20_261_225;
    const pick = <T>(from: readonly T[]): T => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return from[(seed >>> 8) % from.length] as T;
    };
    const base = join(root, "random");
    const folders = ["", "p", "p/q", "p/q/r", "m", "m/n", "m/n/own"].map((name) => join(base, name));
    for (const folder of folders) mkdirSync(folder, { recursive: true });
    const secret = join(base, "m", "n", "own");
    writeFileSync(join(secret, "key"), "OWN");
    const links = Array.from({ length: 12 }, (_, index) => `l${index}`);
    for (const link of links) symlinkSync(pick(folders), join(pick(folders), link), "junction");
    const pieces = [...links, "..", "..", "..", ".", "n", "own", "own", "none"];
    const paths = Array.from({ length: 40_000 }, () =>
      [base, ...Array.from({ length: pick([1, 2, 3, 4, 5, 6]) }, () => pick(pieces)), "key"].join("/"),
    );
    const found = paths.filter(opens);
    expect(found.length).toBeGreaterThan(20);
    expect(found.filter((path) => !judge(path, [secret]))).toEqual([]);
  });

  test("a long text costs no look at the file system, and a path only as many as it has folders that are there", () => {
    const looks = [spyOn(fs, "lstatSync"), spyOn(fs, "statSync"), spyOn(fs.realpathSync, "native")];
    const count = (path: string): number => {
      for (const look of looks) look.mockClear();
      expect(judge(path)).toBe(false);
      return looks.reduce((sum, look) => sum + look.mock.calls.length, 0);
    };
    try {
      // The folder it is judged against is looked at each time, whatever the path is.
      const least = count("x".repeat(1_000_000));
      expect(least).toBeLessThanOrEqual(2);
      for (const text of ["a/", "word /not/there ", "../", "a/../"])
        expect([text, count(text.repeat(Math.ceil(1_000_000 / text.length)))]).toEqual([text, least]);
      // Slashes alone name the root, which is there: its path, it and the folder it is judged against are looked at.
      const began = performance.now();
      expect(count("/".repeat(1_000_000))).toBeLessThanOrEqual(least + 3);
      // Generous, for a slow machine: the looks above are the bound.
      expect(performance.now() - began).toBeLessThan(10_000);
      // Where such a text leads is not told, and not looked for.
      for (const look of looks) look.mockClear();
      expect(leadsTo("a/../".repeat(200_000), place)).toBeUndefined();
      expect(looks.map((look) => look.mock.calls.length)).toEqual([0, 0, 0]);
      // Below the first folder that is not there nothing is looked at, however many follow.
      const few = count("m/".repeat(200));
      expect(count("m/".repeat(2_000))).toBe(few);
      // Windows is asked for its own way to the plain path as well, folder by folder.
      const walks = process.platform === "win32" ? 4 : 3;
      expect(few).toBeLessThanOrEqual(least + walks * root.split(sep).length + 3);
    } finally {
      for (const look of looks) look.mockRestore();
    }
  });

  test.skipIf(process.platform !== "linux")(
    "a path through another process's own links is private: only that process knows its end",
    () => {
      // The process that opens the file is not the one that judges the path.
      const read = Bun.spawnSync(["cat", "/proc/self/cwd/key"], { cwd: own });
      expect(read.stdout.toString()).toBe("OWN");
      for (const path of [
        "/proc/self/cwd/key",
        "/proc/thread-self/cwd/key",
        "/proc/self/fd/3",
        "/dev/fd/3",
        "/dev/stdin",
      ])
        expect([path, judge(path)]).toEqual([path, true]);
      expect(judge(`/proc/${process.pid}/root${own}/key`)).toBe(true);
      expect(judge("/proc/cpuinfo")).toBe(false);
    },
  );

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
