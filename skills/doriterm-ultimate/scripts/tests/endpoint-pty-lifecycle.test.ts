import { describe, expect, test } from "bun:test";
import {
  expectActivityAdmissible,
  type Facts,
  lifecycleOf,
  parseUntil,
  quietBoundaryMs,
  resultState,
} from "../endpoint/pty/lifecycle.ts";

const live = (over: Partial<Facts> = {}): Facts => ({
  outcome: { kind: "live" },
  outputClosed: false,
  quietSinceMs: 0,
  ...over,
});

describe("lifecycle.rs states", () => {
  test("waiting_input begins exactly 1000 ms after the last activity, not at 999", () => {
    expect(lifecycleOf(live(), 999).state).toBe("running");
    expect(lifecycleOf(live(), 1000)).toEqual({
      state: "waiting_input",
      stdinOpen: true,
      outputClosed: false,
    });
  });

  test("closed output closes stdin, so a quiet program is never waiting_input", () => {
    expect(lifecycleOf(live({ outputClosed: true }), 60_000)).toEqual({
      state: "running",
      stdinOpen: false,
      outputClosed: true,
    });
    expect(quietBoundaryMs(live({ outputClosed: true }))).toBeUndefined();
  });

  test("an exit code, a kill and an unavailable status each have their state", () => {
    expect(lifecycleOf(live({ outcome: { kind: "exited", exitCode: 3 } }), 0)).toEqual({
      state: "exited",
      exitCode: 3,
      stdinOpen: false,
      outputClosed: false,
    });
    expect(lifecycleOf(live({ outcome: { kind: "killed" } }), 0).state).toBe("killed");
    expect(lifecycleOf(live({ outcome: { kind: "lost" } }), 0)).toEqual({
      state: "lost",
      reason: "exit_status_unavailable",
      stdinOpen: false,
      outputClosed: false,
    });
  });

  test("the result state follows result.rs", () => {
    expect(resultState({ state: "waiting_input", stdinOpen: true, outputClosed: false })).toBe(
      "running",
    );
    expect(resultState({ state: "killed", stdinOpen: false, outputClosed: true })).toBe(
      "task-failed",
    );
    expect(
      resultState({ state: "exited", exitCode: 0, stdinOpen: false, outputClosed: true }),
    ).toBe("completed");
  });
});

describe("option validation as lifecycle.rs validates it", () => {
  test("until must be a non-empty list of known states", () => {
    expect(parseUntil(["starting", "waiting_input"])).toEqual(["starting", "waiting_input"]);
    expect(parseUntil([])).toBeUndefined();
    expect(parseUntil(["done"])).toBeUndefined();
    expect(parseUntil("exited")).toBeUndefined();
  });

  test("expectActivityMs needs a non-empty write and 250 to 10000 ms", () => {
    expect(expectActivityAdmissible(250, "a")).toBe(true);
    expect(expectActivityAdmissible(10_000, "a")).toBe(true);
    expect(expectActivityAdmissible(249, "a")).toBe(false);
    expect(expectActivityAdmissible(10_001, "a")).toBe(false);
    expect(expectActivityAdmissible(500, "")).toBe(false);
  });
});
