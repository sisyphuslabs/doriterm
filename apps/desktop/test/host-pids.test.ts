import { expect, test } from "bun:test";
import { liveHostPids } from "../e2e/host-pids.ts";

test("restart targets the recorded host, never a helper or another app's host (#4406)", () => {
  // App 1 has wrapper 2, host 3 and helper 4. The second app has wrapper 6 and host 7.
  const processes = "  2  1\n  3  2\n  4  3\n  6  5\n  7  6\n";
  expect(liveHostPids(1, "2 3\n6 7\n", processes)).toEqual([3]);
  expect(liveHostPids(1, "2 4\n", processes)).toEqual([]);
});

test("a second host stays visible until it exits, even if its wrapper is still running", () => {
  const launches = "2 3\n4 5\n";
  expect(liveHostPids(1, launches, "2 1\n3 2\n4 1\n5 4")).toEqual([3, 5]);
  expect(liveHostPids(1, launches, "2 1\n4 1\n5 4")).toEqual([5]);
  expect(liveHostPids(1, launches, "2 1\n4 1")).toEqual([]);
});
