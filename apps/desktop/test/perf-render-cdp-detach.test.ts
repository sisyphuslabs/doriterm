import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { type BenchCore, benchInApp } from "../scripts/perf/render-in-app.ts";

// The terminals and the layout are the core's; here they are records, and each producer's done files are written as
// it starts, so a run that gets past the CDP session finishes without any process (#4603).
const calls = { layouts: 0, killed: 0 };
let next = 0;
const rpc: BenchCore = {
  runTerminal: (_core, argv) => {
    const [, , dir, pane] = argv;
    if (dir !== undefined && pane !== undefined) {
      for (const phase of [1, 2]) writeFileSync(join(dir, `done${phase}-${pane}`), "");
    }
    next += 1;
    return `t-${next}`;
  },
  killTerminal: () => {
    calls.killed += 1;
  },
  writeLayout: () => {
    calls.layouts += 1;
  },
};

interface Session {
  readonly detached: () => number;
  readonly page: Page;
}

/** A page whose CDP session fails `failing` (once) and whose detach throws when `detachFails`. */
function fakePage(failing: string | undefined, detachFails = false): Session {
  let detaches = 0;
  let failed = false;
  const cdp = {
    send: (method: string) => {
      if (method === failing && !failed) {
        failed = true;
        return Promise.reject(new Error(`${method} failed`));
      }
      return Promise.resolve(method === "Performance.getMetrics" ? { metrics: [] } : {});
    },
    detach: () => {
      detaches += 1;
      return detachFails ? Promise.reject(new Error("detach failed")) : Promise.resolve();
    },
  };
  const locator = {
    getByRole: () => locator,
    click: () => Promise.resolve(),
    waitFor: () => Promise.resolve(),
  };
  const page = {
    reload: () => Promise.resolve(),
    getByRole: () => locator,
    waitForFunction: () => Promise.resolve(),
    evaluate: () => Promise.resolve({ frames: [0, 16, 32], longTasks: [] }),
    context: () => ({ newCDPSession: () => Promise.resolve(cdp) }),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions -- only the members benchInApp calls are faked
  return { detached: () => detaches, page: page as unknown as Page };
}

const setup = { core: { url: "", token: "" }, bun: "bun", producer: "producer.mjs", folder: ".", restore: {} };
// oxlint-disable-next-line typescript/consistent-type-assertions -- the fake core-rpc never reads the core
const run = (session: Session) => benchInApp(session.page, setup as never, "build", 1, rpc);

afterEach(() => {
  calls.layouts = 0;
  calls.killed = 0;
});

for (const failing of ["Performance.enable", "Performance.getMetrics"]) {
  test(`a pane count whose ${failing} fails detaches its CDP session once and keeps the error`, async () => {
    const session = fakePage(failing);
    await expect(run(session)).rejects.toThrow(`${failing} failed`);
    expect(session.detached()).toBe(1);
    expect(calls).toEqual({ layouts: 2, killed: 2 });
  });
}

test("a detach that fails too leaves the run's own error and the rest of the cleanup", async () => {
  const session = fakePage("Performance.enable", true);
  await expect(run(session)).rejects.toThrow("Performance.enable failed");
  expect(session.detached()).toBe(1);
  expect(calls).toEqual({ layouts: 2, killed: 2 });
});

test("a pane count that succeeds detaches its CDP session once", async () => {
  const session = fakePage(undefined);
  const result = await run(session);
  expect(result.visible.frames).toBe(2);
  expect(session.detached()).toBe(1);
  expect(calls).toEqual({ layouts: 2, killed: 2 });
});
