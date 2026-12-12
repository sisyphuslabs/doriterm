import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import { RUN_DIR } from "../e2e/run-dir.ts";

/**
 * The typing scenarios of the web harness (apps/web/perf/typing.perf.ts) run in the desktop app (#3545): Electron from
 * this checkout, or the packaged build with DORIFACE_E2E_EXECUTABLE, launched as the desktop e2e suite launches it.
 * Numbers go to PERF_OUT as the web harness writes them, with the engine "electron".
 */
export default defineConfig({
  testDir: ".",
  testMatch: "*.perf.ts",
  outputDir: process.env["PERF_PLAYWRIGHT_DIR"] ?? join(RUN_DIR, "desktop-perf-results"),
  // One app, one host, one core: a second worker would share the machine and its numbers.
  workers: 1,
  timeout: 180_000,
  reporter: "list",
  globalTeardown: "../e2e/leftover-cores.ts",
  metadata: { runDir: RUN_DIR },
});
