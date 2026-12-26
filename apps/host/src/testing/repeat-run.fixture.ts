import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { RUN_DIR, RUN_MARK } from "./run-cores.ts";

// Runs inside the nested suite started by test-run.hc.test.ts.
test("this round owns a live directory", () => {
  const dir = realpathSync(tmpdir());
  expect(process.env[RUN_DIR]).toBe(dir);
  expect(process.env[RUN_MARK]).toBeTruthy();
  console.log("ROUND_DIR " + dir);
});
