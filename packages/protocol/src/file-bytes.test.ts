import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBytesArgv, parseFileBytes } from "./file-bytes.ts";

const run = (argv: readonly string[], env?: Record<string, string>) => {
  const done = Bun.spawnSync([...argv], env === undefined ? {} : { env: { ...process.env, ...env } });
  return { code: done.exitCode, out: new Uint8Array(done.stdout) };
};

test("the script prints the file's stat line, then exactly the bytes asked for", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-"));
  const path = join(dir, "a b.bin");
  writeFileSync(path, new Uint8Array([0, 1, 2, 3, 4, 5]));
  const { code, out } = run(fileBytesArgv(path, 2, 3));
  expect(code).toBe(0);
  const read = parseFileBytes(out);
  expect(read).toMatchObject({ type: "file", size: 6 });
  expect([...read.data]).toEqual([2, 3, 4]);
});

test("a missing file exits 3 and a folder exits 4, so neither is read", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-"));
  expect(run(fileBytesArgv(join(dir, "nope"), 0, 10)).code).toBe(3);
  expect(run(fileBytesArgv(dir, 0, 10)).code).toBe(4);
});

test("a path from ~/ is read from the machine's home", () => {
  const home = mkdtempSync(join(tmpdir(), "file-bytes-home-"));
  writeFileSync(join(home, "n.txt"), "hi");
  const { code, out } = run(fileBytesArgv("~/n.txt", 0, 10), { HOME: home });
  expect(code).toBe(0);
  expect(new TextDecoder().decode(parseFileBytes(out).data)).toBe("hi");
});

test("permission failures are not reported as missing files", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-denied-"));
  const path = join(dir, "private.txt");
  writeFileSync(path, "private");
  try {
    chmodSync(path, 0);
    expect(run(fileBytesArgv(path, 0, 10)).code).toBe(5);
    chmodSync(dir, 0);
    expect(run(fileBytesArgv(path, 0, 10)).code).toBe(5);
  } finally {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true });
  }
});
