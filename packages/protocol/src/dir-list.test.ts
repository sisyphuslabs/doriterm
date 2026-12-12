import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirListArgv, FOLDER_LIMIT, parseDirList } from "./dir-list.ts";

const run = (argv: readonly string[], env?: Record<string, string>) => {
  const done = Bun.spawnSync([...argv], env === undefined ? {} : { env: { ...process.env, ...env } });
  return { code: done.exitCode, out: new Uint8Array(done.stdout) };
};

const folder = () => mkdtempSync(join(tmpdir(), "dir-list-"));

test("a folder lists its folders first, then files and links by name, dotfiles included", () => {
  const dir = folder();
  writeFileSync(join(dir, "b.ts"), "");
  writeFileSync(join(dir, ".env"), "");
  mkdirSync(join(dir, "src"));
  symlinkSync(join(dir, "b.ts"), join(dir, "a-link"));
  const { code, out } = run(dirListArgv(dir));
  expect(code).toBe(0);
  expect(parseDirList(out)).toEqual({
    entries: [
      { kind: "dir", name: "src" },
      { kind: "file", name: ".env" },
      { kind: "link", name: "a-link" },
      { kind: "file", name: "b.ts" },
    ],
    limited: false,
  });
});

test("a name with a tab or a newline comes back whole", () => {
  const dir = folder();
  writeFileSync(join(dir, "odd\tname\nhere"), "");
  expect(parseDirList(run(dirListArgv(dir)).out).entries).toEqual([{ kind: "file", name: "odd\tname\nhere" }]);
});

test("an empty folder lists nothing, a missing one exits 3 and a file exits 4", () => {
  const dir = folder();
  writeFileSync(join(dir, "f"), "");
  mkdirSync(join(dir, "empty"));
  expect(parseDirList(run(dirListArgv(join(dir, "empty"))).out)).toEqual({ entries: [], limited: false });
  expect(run(dirListArgv(join(dir, "nope"))).code).toBe(3);
  expect(run(dirListArgv(join(dir, "f"))).code).toBe(4);
});

test("a folder past the limit lists the first FOLDER_LIMIT entries and says it holds more", () => {
  const dir = folder();
  for (let i = 0; i <= FOLDER_LIMIT + 5; i += 1) writeFileSync(join(dir, `f${String(i).padStart(4, "0")}`), "");
  const list = parseDirList(run(dirListArgv(dir)).out);
  expect(list.limited).toBe(true);
  expect(list.entries).toHaveLength(FOLDER_LIMIT);
});

test("~ and ~/ are the machine's home", () => {
  const home = folder();
  mkdirSync(join(home, "proj"));
  writeFileSync(join(home, "proj", "x"), "");
  expect(parseDirList(run(dirListArgv("~"), { HOME: home }).out).entries).toEqual([{ kind: "dir", name: "proj" }]);
  expect(parseDirList(run(dirListArgv("~/proj"), { HOME: home }).out).entries).toEqual([{ kind: "file", name: "x" }]);
});
