import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFrame, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { attachAfterRun } from "./attach-after-run.ts";
import { HcPipe } from "./hc-pipe.ts";
import { ByteReader } from "./testing/byte-reader.ts";
import { createHcSession, HELLO, type HcSession } from "./testing/hc-session.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "dh-home-")));
const startedIn = realpathSync("/tmp");
let hc: HcSession;
beforeAll(async () => {
  hc = createHcSession("run-home", { HOME: home });
  // The core starts from /tmp, as when the first `hc` a user ran was in /tmp: it keeps that as its own folder.
  const first = Bun.spawn([hc.hc, "exec", "true"], { cwd: "/tmp", env: hc.env, stdout: "ignore", stderr: "inherit" });
  expect(await first.exited).toBe(0);
});
afterAll(async () => {
  await hc.dispose();
  rmSync(home, { recursive: true, force: true });
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The cwd the core gives a run that names no folder, sent through the host's link with or without a home. */
async function cwdOfRunWithoutFolder(withHome: string | undefined): Promise<string | undefined> {
  const core = attachAfterRun(
    new HcPipe({ hc: hc.hc, session: hc.name, env: hc.env, log: () => {} }),
    undefined,
    withHome,
  );
  const reader = new ByteReader();
  core.onData((bytes) => reader.push(bytes));
  try {
    await core.send(HELLO);
    await reader.line();
    const run = { jsonrpc: "2.0", id: 1, method: "terminal.run", params: { argv: ["sh", "-c", "sleep 30"] } };
    await core.send(encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify(run))));
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- frames are read one after another
      const frame = await reader.frame();
      if (new DataView(frame.buffer, frame.byteOffset).getUint32(0, true) !== RPC_CHANNEL) continue;
      const reply: { id?: number; result?: { cwd?: string } } = JSON.parse(decoder.decode(frame.subarray(9)));
      if (reply.id === 1) return reply.result?.cwd;
    }
  } finally {
    core.close();
  }
}

test("a new terminal that names no folder starts in home, not in the /tmp the core was started from (#3040)", async () => {
  expect(await cwdOfRunWithoutFolder(home)).toBe(home);
});

test("without the host's home, the same run starts in the core's own folder: the defect this guards", async () => {
  expect(await cwdOfRunWithoutFolder(undefined)).toBe(startedIn);
});
