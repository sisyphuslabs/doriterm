import { RUN_DIR } from "./e2e/run-dir.ts";
import { availableParallelism } from "node:os";
import { defineConfig, devices } from "@playwright/test";
import { join } from "node:path";
import { E2E_LAYOUT_PORT, E2E_WEB_PORT } from "./e2e/config.ts";
import { declinedTelemetry } from "./e2e/telemetry-choice.ts";
import { e2eWorkers } from "./scripts/e2e-workers.ts";

/** This run's build, apart from any other run's in the same checkout. */
const WEB_OUT = join(RUN_DIR, `doriface-web-e2e-${E2E_WEB_PORT}-dist`);

/**
 * Chromium alone by default, because the required CI job installs only that browser. A wider desktop run is opt-in so
 * `E2E_BROWSERS=all` can prove Firefox and WebKit without making every CI run download three engines.
 */
const WINDOW = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };

/**
 * WebKit on Linux reads navigator.onLine from GLib's network monitor, which asks NetworkManager when it runs. A host whose
 * interface NetworkManager does not manage (systemd-networkd brings it up) reports "disconnected", so every page reads
 * offline and the connection store dials nothing (#636): a joined browser never reconnects after a reload (#3163).
 * The netlink monitor answers from the kernel's routes instead, and Playwright's offline emulation still overrides it.
 */
const WEBKIT_ENV = { ...process.env, GIO_USE_NETWORK_MONITOR: "netlink" };

const e2eProjects = (): { name: string; use: Record<string, unknown> }[] => {
  const chromium = { name: "chromium", use: { ...devices["Desktop Chrome"], ...WINDOW } };
  if ((process.env["E2E_BROWSERS"] ?? "") !== "all") return [chromium];
  return [
    chromium,
    { name: "firefox", use: { ...devices["Desktop Firefox"], ...WINDOW } },
    { name: "webkit", use: { ...devices["Desktop Safari"], ...WINDOW, launchOptions: { env: WEBKIT_ENV } } },
  ];
};

// A CI shard's per-file times (scripts/e2e-shards.ts record), which plan the next run's shards.
const jsonReport = (): ["json", { outputFile: string }][] => {
  const outputFile = process.env["E2E_JSON_REPORT"];
  return outputFile === undefined ? [] : [["json", { outputFile }]];
};

// Playwright stops its web servers and workers (and with them every e2e host and core) on SIGINT, not on SIGTERM, which
// would leave the layout host, its cores and vite preview running: the runner answers SIGTERM with its own SIGINT.
if (process.env["TEST_WORKER_INDEX"] === undefined) process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

export default defineConfig({
  testDir: "e2e",
  // Resolve the UI entry outside node_modules in both discovery and worker processes (#3859).
  tsconfig: "./tsconfig.playwright.json",
  testMatch: "**/*.e2e.ts",
  // Each run its own results, so two runs in one checkout do not clear each other's.
  outputDir: process.env["E2E_OUTPUT_DIR"] ?? "test-results",
  timeout: 60_000,
  // Each worker runs its own e2e host and core (e2e/worker-host.ts), so workers share no terminals. Each worker is also a
  // browser, a host and a core at once: use the same core-bounded budget whether CI is set or unset (From zero runs
  // without CI) so a 4-core runner never oversubscribes four full stacks (#4104, #4526, #2390).
  workers: e2eWorkers(availableParallelism()),
  // Each worker fails the run itself when a spec leaves terminals on its core (e2e/terminal-guard.ts); this reports it.
  globalSetup: "./e2e/terminal-leaks.ts",
  globalTeardown: "./e2e/leftover-hosts.ts",
  // Where this run's hosts and scratch sessions keep their files; the teardown stops any hc process still holding one.
  metadata: { runDir: RUN_DIR },
  forbidOnly: Boolean(process.env["CI"]),
  reporter: process.env["CI"]
    ? [["list"], ["./e2e/failure-reporter.ts"], ["html", { open: "never" }], ...jsonReport()]
    : "list",
  // The window and the pixel ratio are pinned here rather than inherited from a device preset (#862): every spec that
  // measures layout has to measure the same boxes on a Linux runner and on a developer's Mac, and a preset that moves
  // between Playwright releases would move them silently. e2eProjects() carries the same pin into every engine.
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    storageState: declinedTelemetry(`http://127.0.0.1:${E2E_WEB_PORT}`),
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  },
  projects: e2eProjects(),
  webServer: [
    {
      // Only layout.e2e.ts reads this host, and a file's tests run in one worker, so the workers can share it.
      // A capture needs no second machine, and adding one inside a container fails: the capture command sets this.
      command: `${process.env["E2E_SKIP_MACHINE"] === "1" ? "E2E_SKIP_MACHINE=1 " : ""}bun e2e/host.ts layout`,
      url: `http://127.0.0.1:${E2E_LAYOUT_PORT}/healthz`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
    {
      // E2E_WEB_MODE=development serves a dev build (import.meta.env.DEV), for specs that differ by build (#458).
      // The restore specs stand up their own restore route, so this build offers passkey restore (passkey.ts).
      // --bypass-lock: Vite 8.4 refuses a second build or preview of the same project while one runs, but each run builds
      // into its own WEB_OUT and serves its own port, so two runs in one checkout share nothing (#37, e2e-two-runs.ts).
      command: `${process.env["E2E_WEB_MODE"] === "development" ? "NODE_ENV=development " : ""}VITE_PASSKEY_RESTORE=1 bunx --bun vite build --bypass-lock --outDir ${WEB_OUT} --emptyOutDir && bunx --bun vite preview --bypass-lock --outDir ${WEB_OUT} --host 127.0.0.1 --port ${E2E_WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
