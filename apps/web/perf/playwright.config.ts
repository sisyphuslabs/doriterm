import { RUN_DIR } from "../e2e/run-dir.ts";
import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import { E2E_WEB_PORT } from "../e2e/config.ts";

/**
 * The scenario harness (#3459 M1): the e2e suite's real host and core (one worker, so one host), the web app either built
 * from this checkout or, with PERF_WEB_DIST, a build made beforehand, served as it is. perf/run.ts runs it base against
 * candidate; see perf/README.md. Two phone profiles: Chromium at 393x852@3 (the 4x CPU throttle is set per page, see
 * phone-test.ts) and WebKit at the same size, unthrottled, as #3459 measured them.
 */
const WEB = join(import.meta.dirname, "..");
const PREBUILT = process.env["PERF_WEB_DIST"];
const OUT = PREBUILT ?? join(RUN_DIR, `doriface-web-perf-${E2E_WEB_PORT}-dist`);
const PREVIEW = `bunx --bun vite preview --outDir ${JSON.stringify(OUT)} --host 127.0.0.1 --port ${E2E_WEB_PORT} --strictPort`;
const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
/** WebKit on Linux reads navigator.onLine from NetworkManager unless told otherwise (see playwright.config.ts, #636). */
const WEBKIT_ENV = { ...process.env, GIO_USE_NETWORK_MONITOR: "netlink" };

if (process.env["TEST_WORKER_INDEX"] === undefined) process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

export default defineConfig({
  testDir: ".",
  // perf/commits measures an idle workspace with the same host and page, but not as a scenario.
  testMatch: process.env["PERF_IDLE_OUT"] === undefined ? "*.perf.ts" : "commits/idle.probe.ts",
  outputDir: process.env["PERF_PLAYWRIGHT_DIR"] ?? join(RUN_DIR, "perf-results"),
  // One page, one host, one core: a second worker would share the machine and its numbers.
  workers: 1,
  timeout: 180_000,
  globalSetup: "../e2e/terminal-leaks.ts",
  globalTeardown: "../e2e/leftover-hosts.ts",
  metadata: { runDir: RUN_DIR },
  forbidOnly: Boolean(process.env["CI"]),
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    trace: "off",
    serviceWorkers: "block",
    video: process.env["PERF_VIDEO"] === "1" ? { mode: "on", size: { width: 393, height: 852 } } : "off",
  },
  projects: [
    { name: "chromium-phone", use: { browserName: "chromium", ...PHONE } },
    { name: "webkit-phone", use: { browserName: "webkit", ...PHONE, launchOptions: { env: WEBKIT_ENV } } },
  ],
  webServer: {
    command:
      PREBUILT === undefined
        ? `bunx --bun vite build --outDir ${JSON.stringify(OUT)} --emptyOutDir && ${PREVIEW}`
        : PREVIEW,
    cwd: WEB,
    url: `http://127.0.0.1:${E2E_WEB_PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
