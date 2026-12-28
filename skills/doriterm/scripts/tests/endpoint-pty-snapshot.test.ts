import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TerminalHeadTailBuffer } from "../endpoint/pty/buffer.ts";
import { ptyPaths } from "../endpoint/pty/paths.ts";
import { readFinalFrame, writeFinalSnapshot } from "../endpoint/pty/snapshot.ts";
import { scratchDir } from "./support/scratch.ts";

describe("the final snapshot", () => {
  test("answers frames with cursors after the session is gone", () => {
    const root = scratchDir();
    const roots = { state: join(root, "state"), sockets: join(root, "socks") };
    const buffer = new TerminalHeadTailBuffer();
    buffer.append(new TextEncoder().encode("one\r\ntwo  \r\n"));
    writeFinalSnapshot(roots, "s1", "s1", {
      lifecycle: { state: "exited", exitCode: 2, stdinOpen: false, outputClosed: true },
      view: buffer.view(),
      timing: { startedAtMs: 5, elapsedMs: 7 },
    });
    expect(readFinalFrame(roots, "s1", {})).toMatchObject({
      output: "one\r\ntwo  \r\n",
      state: "completed",
      exitCode: 2,
      lastSeq: 12,
      elapsedMs: 7,
    });
    expect(readFinalFrame(roots, "s1", { lastSeq: 5 })?.output).toBe("two  \r\n");
    expect(existsSync(ptyPaths(roots, "s1").snapshotTemp)).toBe(false);
  });
});
