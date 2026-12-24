import { expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import type { Rpc } from "../src/rpc.ts";
import { localCore } from "./support/local-core.ts";

test.each([
  ["between its ranges", 64],
  ["before its only range", 1024],
])("readBytes refuses a file replaced by one of the same size %s", async (_, stdoutBytes) => {
  const core = localCore([{ name: "box" }], { stdoutBytes });
  const path = join(core.home("box"), "log.bin");
  writeFileSync(path, "1".repeat(200));
  let ranges = 0;
  const rpc: Rpc = async (method, params) => {
    const ranged = JSON.stringify(params ?? {}).includes("tail -c");
    if (ranged && ++ranges === (stdoutBytes < 200 ? 3 : 1)) {
      writeFileSync(`${path}.new`, "2".repeat(200));
      renameSync(`${path}.new`, path);
    }
    return core.rpc(method, params);
  };
  const box = await connect({ rpc }).machines.get("box");

  await expect(box.files.readBytes(path)).rejects.toMatchObject({ kind: "busy" });
  expect(new TextDecoder().decode(await box.files.readBytes(path))).toBe("2".repeat(200));
});

// The kernel makes these for whoever reads them: each process finds another inode and time.
test.skipIf(process.platform !== "linux")("readBytes reads a file of /proc", async () => {
  const box = await connect({ rpc: localCore([{ name: "box" }]).rpc }).machines.get("box");

  const limits = new TextDecoder().decode(await box.files.readBytes("/proc/self/limits"));

  expect(limits).toContain("Max open files");
});
