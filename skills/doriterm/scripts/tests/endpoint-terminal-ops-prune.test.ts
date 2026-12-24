import { describe, expect, test } from "bun:test";
import { existsSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../endpoint/clock.ts";
import { ptyPaths, removeOwned, type Roots, UnsafePathError } from "../endpoint/pty/paths.ts";
import { pruneSnapshots, realPruneIo, SNAPSHOT_RETENTION_MS } from "../endpoint/pty-prune.ts";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import {
  endedRecording,
  frameReply,
  freshRoots,
  scriptedDial,
} from "./support/terminal-ops-fakes.ts";

const NOW = 1_800_000_000_000;
const clock: Clock = { now: () => NOW, after: () => () => {} };
const exited = { state: "exited", exitCode: 0, stdinOpen: false, outputClosed: true } as const;

const aged = (roots: Roots, session: string, ageMs: number): string => {
  endedRecording(roots, session, "x", exited);
  const path = ptyPaths(roots, session).snapshot;
  const at = (NOW - ageMs) / 1000;
  utimesSync(path, at, at);
  return path;
};

describe("pruneSnapshots", () => {
  test("removes only snapshots past 24 hours whose recorder is silent", async () => {
    const roots = freshRoots();
    const old = aged(roots, "t1", SNAPSHOT_RETENTION_MS + 1);
    const fresh = aged(roots, "t2", SNAPSHOT_RETENTION_MS);
    const live = aged(roots, "t3", SNAPSHOT_RETENTION_MS + 1);
    const stuck = aged(roots, "t4", SNAPSHOT_RETENTION_MS + 1);
    const script = scriptedDial();
    script.recorders.set("t3", () => frameReply("t3", ""));
    script.recorders.set("t4", () => {
      throw new TerminalInvokeError("terminal_error", "no reply");
    });
    expect(await pruneSnapshots(roots, clock, script.dial)).toEqual(["t1"]);
    expect([old, fresh, live, stuck].map((path) => existsSync(path))).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });

  test("a folder that does not exist yet prunes nothing", async () => {
    expect(await pruneSnapshots(freshRoots(), clock, scriptedDial().dial)).toEqual([]);
  });

  test("a listed name that is not a checked session's .json never reaches unlink", async () => {
    const roots = freshRoots();
    const unlinked: string[] = [];
    const listed = [
      "..json",
      ".json",
      "a.json.tmp",
      "a b.json",
      "../up.json",
      "ok.json",
      "ok.sock",
    ];
    const removed = await pruneSnapshots(roots, clock, scriptedDial().dial, {
      list: () => listed,
      modifiedMs: () => 0,
      unlink: (path) => unlinked.push(path),
    });
    expect(removed).toEqual(["ok"]);
    expect(unlinked).toEqual([join(roots.state, "endpoint", "pty", "ok.json")]);
  });
});

describe("removing a snapshot", () => {
  const refused = (roots: Roots, session: string): void => {
    const unlinked: string[] = [];
    expect(() => removeOwned(roots, session, "snapshot", (path) => unlinked.push(path))).toThrow(
      UnsafePathError,
    );
    expect(unlinked).toEqual([]);
  };

  test("refuses names and roots it cannot prove are a session's snapshot", () => {
    const roots = freshRoots();
    for (const session of ["", ".", "..", "../t1", "a/b", "a b", "x".repeat(65)]) {
      refused(roots, session);
    }
    refused({ state: "relative", sockets: roots.sockets }, "t1");
    refused({ state: "/", sockets: roots.sockets }, "t1");
    refused({ state: "/a/../b", sockets: roots.sockets }, "t1");
  });

  test("builds the path from the roots and the name, and a missing file is not an error", () => {
    const roots = freshRoots();
    const unlinked: string[] = [];
    removeOwned(roots, "t1", "snapshot", (path) => unlinked.push(path));
    expect(unlinked).toEqual([join(roots.state, "endpoint", "pty", "t1.json")]);
    removeOwned(roots, "t1", "snapshot", realPruneIo.unlink);
  });
});
