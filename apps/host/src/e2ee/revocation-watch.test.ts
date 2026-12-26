import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchRevocations } from "./revocation-watch.ts";

test("a change whose state cannot be read is logged, and the next one is still heard", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-state-watch-"));
  const logs: string[] = [];
  let heard = Promise.withResolvers<void>();
  let broken = true;
  const stop = watchRevocations(
    dir,
    () => {
      heard.resolve();
      if (broken) throw new Error("mesh.json: unsupported format");
    },
    (line) => void logs.push(line),
  );
  try {
    writeFileSync(join(dir, "mesh.json"), "{");
    await heard.promise;
    broken = false;
    heard = Promise.withResolvers<void>();
    writeFileSync(join(dir, "devices.json"), "{}");
    await heard.promise;
    expect(logs[0]).toBe("state watch: a change could not be applied: Error: mesh.json: unsupported format");
  } finally {
    stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
