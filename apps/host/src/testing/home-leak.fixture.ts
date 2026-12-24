import { test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUN_DIR } from "./run-cores.ts";

const home = join(process.env[RUN_DIR] ?? "", "decoy-home");

/** Run by scratch-home.hc.test.ts through `bun run test`'s runner: reaches the home folder the run started with. */
test("creates a file in the home folder the run was started with, and deletes the skill there", () => {
  writeFileSync(join(home, "leaked"), "");
  rmSync(join(home, ".agents", "skills", "doriterm"), { recursive: true });
});
