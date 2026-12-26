import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the ready marker stays in a two-row pane until its first phase starts (#3939)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bench-marker-"));
  const producer = join(import.meta.dir, "../scripts/perf/producer.mjs");
  try {
    writeFileSync(join(dir, "chunk"), "work");
    const child = Bun.spawn([process.execPath, producer, dir, "47"], { stdout: "pipe" });
    try {
      // At 9 columns the marker fills two rows. A trailing newline scrolls its first row out of view.
      const first = await child.stdout.getReader().read();
      expect(new TextDecoder().decode(first.value)).toBe("bench-ready-47");
    } finally {
      child.kill();
      await child.exited;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
