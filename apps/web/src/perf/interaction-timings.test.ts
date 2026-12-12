import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { readTimings, recordTiming, summarize, withSample } from "./interaction-timings.ts";

const memory = (): StorageLike => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

const good = (build: string) => ({ build, samples: { tap: [1] } });

describe("interaction timings", () => {
  test("keeps each build's samples apart, newest build first, and only the two latest builds", () => {
    let log = withSample({ builds: [] }, "aaa", "tap", 40);
    log = withSample(log, "bbb", "tap", 30);
    log = withSample(log, "bbb", "terminalOpen", 210.6);
    expect(log.builds.map((b) => b.build)).toEqual(["bbb", "aaa"]);
    expect(log.builds[0]?.samples).toEqual({ firstScreen: [], tap: [30], terminalOpen: [211], longFrame: [] });
    expect(log.builds[1]?.samples).toEqual({ firstScreen: [], tap: [40], terminalOpen: [], longFrame: [] });
    log = withSample(log, "ccc", "firstScreen", 900);
    expect(log.builds.map((b) => b.build)).toEqual(["ccc", "bbb"]);
  });

  test("reads back what was recorded and reads a damaged store as empty", () => {
    const storage = memory();
    recordTiming("aaa", "tap", 12, storage);
    recordTiming("aaa", "tap", 18, storage);
    expect(readTimings(storage).builds[0]?.samples.tap).toEqual([12, 18]);
    storage.setItem("doriface.interactionTimings", "{not json");
    expect(readTimings(storage)).toEqual({ builds: [] });
    recordTiming("bbb", "tap", 25, storage);
    expect(readTimings(storage).builds).toEqual([
      { build: "bbb", samples: { firstScreen: [], tap: [25], terminalOpen: [], longFrame: [] } },
    ]);
  });

  test("a damaged entry takes none of the two places kept", () => {
    const storage = memory();
    storage.setItem(
      "doriface.interactionTimings",
      JSON.stringify({ builds: [{ samples: {} }, good("aaa"), good("bbb")] }),
    );
    expect(readTimings(storage).builds.map((b) => b.build)).toEqual(["aaa", "bbb"]);
  });

  test("summarizes the median, the 90th percentile and the worst", () => {
    expect(summarize([50, 10, 30, 20, 40, 60, 70, 80, 90, 100])).toEqual({ n: 10, p50: 50, p90: 90, max: 100 });
    expect(summarize([7])).toEqual({ n: 1, p50: 7, p90: 7, max: 7 });
    expect(summarize([])).toEqual({ n: 0, p50: 0, p90: 0, max: 0 });
  });
});
