import type { Terminal } from "@doriface/protocol";
import { beforeEach, describe, expect, test } from "bun:test";
import {
  endedAgo,
  endedLineDetail,
  endedLineLabel,
  endedNoteOf,
  endedNotices,
  endedText,
  endedWho,
  endedWhy,
  endedWhyText,
  recordEnded,
  type EndedNote,
} from "./ended-notice.ts";

const terminal = (over: Partial<Terminal> = {}): Terminal => ({
  address: "t7",
  argv: ["env", "PS1=$ ", "sh"],
  cols: 80,
  created_ms: 1_000,
  cwd: "/work/api",
  labels: {},
  name: "nightly-build",
  rows: 24,
  screen: "exact",
  state: "finished",
  ...over,
});

const finished = (over: Partial<Terminal>): Terminal => terminal({ finished_ms: 10_000, ...over });

const noteOf = (over: Partial<Terminal>, options: { knownAbnormal?: boolean; now?: number } = {}): EndedNote => {
  const note = endedNoteOf(finished(over), options);
  if (note === null) throw new Error("expected an ended note");
  return note;
};

beforeEach(() => {
  endedNotices.bind(`test-${crypto.randomUUID()}`);
});

describe("what the workspace line says about an end from outside", () => {
  test("a shell killed with signal 9 names the terminal, the age, and the signal", () => {
    const note = noteOf({ reason: "exited", exit_code: null, signal: 9 });
    expect(note.why).toEqual({ kind: "signal", signal: 9 });
    expect(endedText(note, 10_000)).toBe("nightly-build ended just now: killed by signal 9");
    expect(endedText(note, 70_000)).toBe("nightly-build ended 1m ago: killed by signal 9");
  });

  test("a lost terminal says it was lost, whether its holder died or a kept restart failed", () => {
    expect(endedWhyText(noteOf({ reason: "holder_lost" }).why)).toBe("the terminal was lost");
  });

  test("a terminal stopped by a restart says it was no longer running after a restart", () => {
    expect(endedWhyText(noteOf({ reason: "stopped_by_restart" }).why)).toBe("it was no longer running after a restart");
  });

  test("the core's other reasons each have plain words true in every path", () => {
    for (const [reason, text] of [
      ["server_stop", "Doriterm's terminals were stopped on the computer it ran on"],
      ["host_shutdown", "the computer was shutting down, restarting or signing out"],
      ["signaled", "killed by a signal"],
    ] as const)
      expect(endedWhyText(noteOf({ reason }).why)).toBe(text);
    expect(endedWhyText(noteOf({ reason: "signaled", signal: 15 }).why)).toBe("killed by signal 15");
  });

  test("an unknown reason stays ended and never invents a cause", () => {
    const note = noteOf({ reason: "something_new" });
    expect(note.why).toEqual({ kind: "unknown" });
    expect(endedWhyText(note.why)).toBeNull();
    expect(endedText(note, 10_000)).toBe("nightly-build ended just now");
  });

  test("a finished terminal whose reason is missing says ended only when the page saw it end from outside", () => {
    expect(endedWhy({ state: "finished" })).toBeNull();
    const note = noteOf({ reason: null }, { knownAbnormal: true, now: 12_000 });
    expect(note.why).toEqual({ kind: "unknown" });
    expect(endedText(note, 12_000)).toBe("nightly-build ended just now");
  });

  test("a signal on an older core's record with no reason is still a signal, and a normal exit stays silent", () => {
    expect(endedWhy({ state: "finished", signal: 9 })).toEqual({ kind: "signal", signal: 9 });
    expect(endedWhy({ state: "finished", exit_code: 0 })).toBeNull();
    expect(endedWhy({ state: "finished", signal: 2 })).toBeNull();
  });

  test("an added machine is named with the terminal", () => {
    const note = noteOf({ address: "box/t4", reason: "holder_lost" });
    expect(endedWho(note)).toBe("nightly-build on box");
    expect(endedText(note, 10_000)).toBe("nightly-build on box ended just now: the terminal was lost");
  });

  test("ages read just now, minutes, hours and days", () => {
    expect(endedAgo(10_000, 10_000)).toBe("just now");
    expect(endedAgo(10_000, 69_999)).toBe("just now");
    expect(endedAgo(10_000, 70_000)).toBe("1m ago");
    expect(endedAgo(10_000, 10_000 + 3_600_000)).toBe("1h ago");
    expect(endedAgo(10_000, 10_000 + 24 * 3_600_000)).toBe("1 day ago");
    expect(endedAgo(10_000, 10_000 + 48 * 3_600_000)).toBe("2 days ago");
  });
});

describe("ends that stay silent", () => {
  test("a program that ended by itself with an exit code says nothing", () => {
    for (const exit_code of [0, 1, 3, 130])
      expect(endedWhy({ state: "finished", reason: "exited", exit_code, signal: null })).toBeNull();
  });

  test("Ctrl+C and Ctrl+\\ say nothing, whether exited or signaled", () => {
    for (const signal of [2, 3]) {
      expect(endedWhy({ state: "finished", reason: "exited", exit_code: null, signal })).toBeNull();
      expect(endedWhy({ state: "finished", reason: "signaled", exit_code: null, signal })).toBeNull();
    }
    expect(endedWhy({ state: "finished", reason: "signaled", exit_code: null, signal: 9 })).toEqual({
      kind: "signal",
      signal: 9,
    });
  });

  test("a terminal the person closed here or on another device says nothing", () => {
    expect(endedWhy({ state: "finished", reason: "killed", exit_code: null, signal: 1 })).toBeNull();
    expect(recordEnded(finished({ reason: "killed" }))).toBeNull();
    expect(endedNotices.snapshot()).toEqual([]);
  });

  test("a live terminal and an older core's finished record with no facts say nothing", () => {
    expect(endedWhy({ state: "live", reason: "holder_lost" })).toBeNull();
    expect(endedWhy({ state: "finished", reason: null })).toBeNull();
    expect(endedWhy({ state: "finished" })).toBeNull();
    expect(recordEnded(terminal())).toBeNull();
    expect(endedNotices.snapshot()).toEqual([]);
  });
});

describe("the workspace line", () => {
  test("a second ending before dismissal shows the newest and counts the earlier one, and the detail lists both", () => {
    recordEnded(finished({ address: "t7", name: "api", reason: "holder_lost", finished_ms: 10_000 }));
    recordEnded(
      finished({ address: "t8", name: "build", reason: "exited", exit_code: null, signal: 9, finished_ms: 70_000 }),
    );
    const notes = endedNotices.snapshot();
    expect(endedLineLabel(notes, 70_000)).toBe("build ended just now: killed by signal 9 (+1 earlier)");
    expect(endedLineDetail(notes, 70_000)).toBe(
      "build ended just now: killed by signal 9. api ended 1m ago: the terminal was lost.",
    );
  });

  test("a repeated report of the same ending is one note", () => {
    const one = finished({ reason: "holder_lost" });
    recordEnded(one);
    recordEnded(one);
    expect(endedNotices.snapshot()).toHaveLength(1);
    expect(endedNotices.saysEnded("t7")).toBe(true);
  });

  test("dismissing clears the whole line, and a later ending starts a fresh one", () => {
    recordEnded(finished({ address: "t7", name: "api", reason: "holder_lost", finished_ms: 10_000 }));
    recordEnded(finished({ address: "t8", name: "build", reason: "holder_lost", finished_ms: 20_000 }));
    endedNotices.dismiss();
    expect(endedNotices.snapshot()).toEqual([]);
    expect(endedNotices.saysEnded("t7")).toBe(false);
    recordEnded(finished({ address: "t9", name: "test", reason: "stopped_by_restart", finished_ms: 80_000 }));
    expect(endedLineLabel(endedNotices.snapshot(), 80_000)).toBe(
      "test ended just now: it was no longer running after a restart",
    );
  });

  test("another core's endings are not news", () => {
    recordEnded(finished({ address: "t7", reason: "holder_lost" }));
    endedNotices.bind("another-core");
    expect(endedNotices.snapshot()).toEqual([]);
  });
});
