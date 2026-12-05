import { RUN_DIR } from "../../e2e/run-dir.ts";
import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import { E2E_WEB_PORT } from "../../e2e/config.ts";

/**
 * The evidence capture (record.ts): the e2e suite's real host and core (one worker, so one host) and the web build
 * EVIDENCE_WEB_DIST served as it is, in EVIDENCE_BROWSER (chromium or webkit).
 */
const WEB = join(import.meta.dirname, "../..");
const DIST = process.env["EVIDENCE_WEB_DIST"];
if (DIST === undefined) throw new Error("EVIDENCE_WEB_DIST is not set: run the capture through record.ts");
const BROWSER = process.env["EVIDENCE_BROWSER"] ?? "chromium";
if (BROWSER !== "chromium" && BROWSER !== "webkit")
  throw new Error(`EVIDENCE_BROWSER is chromium or webkit, not ${BROWSER}`);

if (process.env["TEST_WORKER_INDEX"] === undefined) process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

export default defineConfig({
  testDir: ".",
  testMatch: "capture.e2e.ts",
  outputDir: process.env["EVIDENCE_PLAYWRIGHT_DIR"] ?? join(RUN_DIR, "evidence-results"),
  workers: 1,
  timeout: 600_000,
  globalSetup: "../../e2e/terminal-leaks.ts",
  globalTeardown: "../../e2e/leftover-hosts.ts",
  metadata: { runDir: RUN_DIR },
  forbidOnly: Boolean(process.env["CI"]),
  reporter: "list",
  use: {
    browserName: BROWSER,
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    trace: "off",
    // WebKit on Linux reads navigator.onLine from NetworkManager unless told to ask the kernel (playwright.config.ts).
    launchOptions: BROWSER === "webkit" ? { env: { ...process.env, GIO_USE_NETWORK_MONITOR: "netlink" } } : {},
  },
  webServer: {
    command: `bunx --bun vite preview --outDir ${JSON.stringify(DIST)} --host 127.0.0.1 --port ${E2E_WEB_PORT} --strictPort`,
    cwd: WEB,
    url: `http://127.0.0.1:${E2E_WEB_PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
