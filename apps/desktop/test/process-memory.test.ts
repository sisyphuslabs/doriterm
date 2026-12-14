import { expect, test } from "bun:test";
import { type ProcessMemory, treeMemory } from "../e2e/process-memory.ts";

const entry = (pid: number, name: string, rssKiB: number): ProcessMemory => ({
  pid,
  ppid: 1,
  name,
  rssKiB,
  pssKiB: undefined,
});

test("the host, its wrapper and herdr-core are counted apart from Electron, by name or by whole path (macOS ps)", () => {
  const memory = treeMemory([
    entry(1, "/Applications/Doriterm.app/Contents/MacOS/Doriterm", 100),
    entry(
      2,
      "/Applications/Doriterm.app/Contents/Frameworks/Doriterm Helper (Renderer).app/Contents/MacOS/Doriterm Helper (Renderer)",
      50,
    ),
    entry(3, "/opt/homebrew/bin/bun", 30),
    entry(4, "/Applications/Doriterm.app/Contents/Resources/bin/doriface-host", 20),
    entry(5, "/tmp/hc/hc", 10),
    entry(6, "herdr-core", 5),
    entry(7, "bun.exe", 3),
  ]);
  expect(memory).toMatchObject({ electronRssKiB: 150, electronProcesses: 2, otherRssKiB: 68 });
});
