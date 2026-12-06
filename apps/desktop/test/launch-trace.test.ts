import { describe, expect, test } from "bun:test";
import { launchBreakdown, outOfOrder } from "../e2e/launch-breakdown.ts";
import { type LaunchTrace, type PromptPage, watchFirstPrompt } from "../src/shared/launch-trace.ts";

/** A page whose rows, clock, frames and timers the test drives by hand. */
function fakePage(rows: { textContent: string | null }[]) {
  let now = 0;
  let mutated: (() => void) | undefined;
  const frames: (() => void)[] = [];
  const timers: (() => void)[] = [];
  const page: PromptPage = {
    document: { documentElement: {}, querySelectorAll: () => rows },
    performance: {
      timeOrigin: 1_000,
      now: () => now,
      getEntriesByType: (type) => (type === "paint" ? [{ name: "first-paint", startTime: 5 }] : []),
    },
    MutationObserver: class {
      constructor(callback: () => void) {
        mutated = callback;
      }
      observe(): void {}
      disconnect(): void {
        mutated = undefined;
      }
    },
    MessageChannel: class {
      #listener: (() => void) | undefined;
      readonly port1 = {
        addEventListener: (_type: "message", listener: () => void) => {
          this.#listener = listener;
        },
        start: () => undefined,
      };
      readonly port2 = { postMessage: () => queueMicrotask(() => this.#listener?.()) };
    },
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout: (callback) => timers.push(callback),
    clearTimeout: () => undefined,
  };
  return {
    page,
    at: (ms: number) => {
      now = ms;
    },
    mutate: () => mutated?.(),
    frame: () => frames.shift()?.(),
    expire: () => timers.shift()?.(),
  };
}

describe("the first prompt watch (#3459 S5)", () => {
  test("resolves on the frame after a row first shows the prompt, on the epoch clock", async () => {
    const rows: { textContent: string | null }[] = [];
    const fake = fakePage(rows);
    const watched = watchFirstPrompt(fake.page, "dt$ ", 30_000);
    rows.push({ textContent: "dt$ " });
    fake.at(40);
    fake.mutate();
    fake.at(52);
    fake.frame();
    expect(await watched).toEqual({ timeOrigin: 1_000, firstPrompt: 1_052, paints: { "first-paint": 1_005 } });
  });

  test("resolves with no prompt when none shows before the timeout", async () => {
    const fake = fakePage([{ textContent: "loading" }]);
    const watched = watchFirstPrompt(fake.page, "dt$ ", 30_000);
    fake.mutate();
    fake.expire();
    expect((await watched).firstPrompt).toBeNull();
  });
});

describe("a launch's breakdown", () => {
  const trace: LaunchTrace = {
    processStart: 10_010,
    steps: { mainStart: 10_080, mainLoaded: 10_120, appReady: 10_125, windowCreated: 10_140, shown: 10_230 },
    paints: { "first-contentful-paint": 10_400 },
    versions: { electron: "45.2.1", chrome: "156", node: "24" },
    platform: "linux",
    arch: "x64",
  };

  test("puts every step in milliseconds since the spawn and names the first one missing", () => {
    const breakdown = launchBreakdown(trace, { spawnedAt: 10_000, hostSpawnedAt: 10_200, hostUpAt: 10_260 });
    expect(breakdown).toMatchObject({ processStart: 10, shown: 230, firstContentfulPaint: 400, hostUp: 260 });
    expect(outOfOrder(breakdown)).toBe("firstPrompt");
    const done = launchBreakdown(
      { ...trace, steps: { ...trace.steps, firstPrompt: 10_700 } },
      { spawnedAt: 10_000, hostSpawnedAt: undefined, hostUpAt: undefined },
    );
    expect(outOfOrder(done)).toBeUndefined();
  });
});
