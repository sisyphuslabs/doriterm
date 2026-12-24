import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openInstaller } from "../src/main/installer-file.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("an installer that is there passes, and one that is gone is refused with the system's reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "installer-file-"));
  dirs.push(dir);
  const file = join(dir, "Doriterm-setup.exe");
  expect(() => openInstaller(file)).toThrow(
    /^Windows could not open the downloaded installer \(ENOENT: no such file or directory\)$/,
  );
  writeFileSync(file, "setup");
  expect(() => openInstaller(file)).not.toThrow();
});
