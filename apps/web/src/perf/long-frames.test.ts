import { expect, test } from "bun:test";
import type { TimingKind } from "./interaction-timings.ts";
import { LONG_FRAME_MS, watchLongFrames } from "./long-frames.ts";

/** A long-animation-frame observer the test feeds, and the samples recorded from it. */
function rig({ supported = true, hidden = false } = {}) {
  let feed: ((durations: readonly number[]) => void) | null = null;
  let disconnected = false;
  const recorded: [TimingKind, number][] = [];
  const stop = watchLongFrames("b1", {
    supported: () => supported,
    hidden: () => hidden,
    observe: (onEntries) => {
      feed = (durations) => onEntries(durations.map((duration) => ({ duration })));
      return () => {
        disconnected = true;
      };
    },
    record: (_build, kind, ms) => void recorded.push([kind, ms]),
  });
  return {
    stop,
    recorded,
    feed: (durations: readonly number[]) => feed?.(durations),
    disconnected: () => disconnected,
  };
}

test("each long animation frame of 50 ms or more is kept as a longFrame sample; shorter ones are not (#3459 M4)", () => {
  const { recorded, feed } = rig();
  feed([30, LONG_FRAME_MS, 120]);
  expect(recorded).toEqual([
    ["longFrame", LONG_FRAME_MS],
    ["longFrame", 120],
  ]);
  expect(LONG_FRAME_MS).toBe(50);
});

test("nothing is kept while the page is hidden, and an engine without the entry observes nothing", () => {
  const hidden = rig({ hidden: true });
  hidden.feed([200]);
  expect(hidden.recorded).toEqual([]);
  const unsupported = rig({ supported: false });
  unsupported.feed([200]);
  expect(unsupported.recorded).toEqual([]);
});

test("stopping disconnects the observer and records nothing after", () => {
  const { stop, recorded, feed, disconnected } = rig();
  stop();
  feed([200]);
  expect(disconnected()).toBe(true);
  expect(recorded).toEqual([]);
});
