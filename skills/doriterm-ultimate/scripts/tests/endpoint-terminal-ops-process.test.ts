import { expect, test } from "bun:test";
import { realClock } from "../endpoint/clock.ts";
import { recordedTerminalOps } from "../endpoint/terminal-ops.ts";
import { recorderDial } from "../endpoint/terminal-ops-dial.ts";
import { count, rawOf, text } from "../src/json.ts";
import { ended, endGroup } from "./support/local-procs.ts";
import { fallbackOps } from "./support/terminal-ops-fakes.ts";
import { liveCore, PTY_MAIN } from "./support/terminal-ops-live.ts";

const PROGRAM = "stty -icanon -echo min 1; printf READY; head -c 2; cat";

test("a recorded command takes two bytes without a newline, gives them back, and answers from its snapshot after a kill", async () => {
  const core = liveCore();
  const dial = recorderDial(core.roots, realClock, 8_000);
  const ops = recordedTerminalOps({
    hc: core.hc,
    roots: core.roots,
    bun: process.execPath,
    main: PTY_MAIN,
    clock: realClock,
    dial,
    fallback: fallbackOps().ops,
  });
  // Reads from a cursor until `want` bytes arrived; a frame without until waits for new bytes.
  const readFrom = async (handle_id: string, from: number, want: number) => {
    let output = "";
    let lastSeq = from;
    for (let look = 0; look < 8 && output.length < want; look += 1) {
      const frame = rawOf(await ops.wait_for_command({ handle_id, last_seq: lastSeq }));
      output += text(frame, "output") ?? "";
      lastSeq = count(frame, "lastSeq") ?? lastSeq;
    }
    return { output, lastSeq };
  };
  try {
    const first = rawOf(await ops.exec_command({ cmd: PROGRAM }));
    const handle = text(first, "handleId") ?? "";
    expect(handle).toBe("t7");
    const ready = await readFrom(handle, 0, "READY".length);
    expect(ready.output).toBe("READY");
    expect(
      rawOf(await ops.write_stdin({ handle_id: handle, data: "ab" }))["lifecycle"],
    ).toMatchObject({
      stdinOpen: true,
    });
    expect((await readFrom(handle, ready.lastSeq, 2)).output).toBe("ab");
    expect(await ops.kill_terminal({ handle_id: handle })).toMatchObject({
      handleId: handle,
      state: "task-failed",
      reason: "killed",
      lifecycle: { state: "killed" },
    });
    expect(await core.procOf(handle).exited).toBe(137);
    expect(await dial(handle, { kind: "kill" })).toBeUndefined();
    expect(await ops.wait_for_command({ handle_id: handle })).toMatchObject({
      handleId: handle,
      output: "READYab",
      state: "task-failed",
      lastSeq: 7,
      lifecycle: { state: "killed", stdinOpen: false },
    });
  } finally {
    for (const proc of core.all()) {
      if (!ended(proc)) endGroup(proc);
      await proc.exited;
    }
  }
});
