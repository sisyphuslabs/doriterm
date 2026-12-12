import { test as e2e } from "../e2e/fixtures.ts";
import { cdpOf } from "./measure.ts";
import { addProbe } from "./probe.ts";

/** The phone profile's CPU slowdown on Chromium (#3459 measured at 4x); PERF_THROTTLE=1 turns it off. */
const THROTTLE = Number(process.env["PERF_THROTTLE"] ?? "4");

/**
 * The e2e fixtures (a real host and core per worker, loopback settings, pinned fonts) plus the harness's own page setup:
 * the in-page probe on every engine, and on Chromium the CPU throttle for the whole test, so the app reaches the measured
 * state the way a slow phone does.
 */
export const test = e2e.extend<{ phoneProfile: undefined }>({
  phoneProfile: [
    async ({ page }, use) => {
      await addProbe(page);
      const cdp = await cdpOf(page);
      if (cdp !== null && THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect } from "../e2e/fixtures.ts";
