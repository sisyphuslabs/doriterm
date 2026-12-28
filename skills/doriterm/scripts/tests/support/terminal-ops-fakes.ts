import { join } from "node:path";
import type { Clock } from "../../endpoint/clock.ts";
import { viewOf } from "../../endpoint/pty/buffer.ts";
import type { TerminalLifecycle } from "../../endpoint/pty/lifecycle.ts";
import type { Roots } from "../../endpoint/pty/paths.ts";
import type { PtyRequest } from "../../endpoint/pty/protocol.ts";
import { writeFinalSnapshot } from "../../endpoint/pty/snapshot.ts";
import type { TerminalOps } from "../../endpoint/terminal-ops.ts";
import type { Dial } from "../../endpoint/terminal-ops-reply.ts";
import { coreError } from "../../src/errors.ts";
import { hcClient } from "../../src/hc/client.ts";
import { rawOf, type Raw, text } from "../../src/json.ts";
import { asHcAnswers, terminalRow } from "./hc-shapes.ts";
import { scratchDir } from "./scratch.ts";

export const BUN = "/opt/bun dir/bun";
export const MAIN = "/opt/tree/endpoint/main.ts";

export const freshRoots = (): Roots => {
  const root = scratchDir();
  return { state: join(root, "herdr-bunshin"), sockets: join(root, "sockets") };
};

/** A clock on which every wait passes at once, moving time by the wait. */
export const passingClock = (start = 0) => {
  let now = start;
  const clock: Clock = {
    now: () => now,
    after: (ms, fire) => {
      now += Math.max(ms, 0);
      queueMicrotask(fire);
      return () => {};
    },
  };
  return { clock, now: () => now };
};

type Seen = { state: "live" | "finished"; text: string };

/** An hc core that records terminal.run and answers get, read and kill from a table the test sets. */
export const fakeCore = (onRun: (address: string, params: Raw) => void = () => {}) => {
  const runs: Raw[] = [];
  const kills: string[] = [];
  const terminals = new Map<string, Seen>();
  let next = 7;
  const find = (params: Raw | undefined): [string, Seen] => {
    const address = text(rawOf(params), "terminal") ?? "";
    const seen = terminals.get(address);
    if (seen === undefined) throw coreError("not_found", `no terminal ${address}`);
    return [address, seen];
  };
  const hc = hcClient(
    asHcAnswers(async (method, params) => {
      if (method === "terminal.run") {
        const address = `t${next++}`;
        runs.push(rawOf(params));
        terminals.set(address, { state: "live", text: "" });
        onRun(address, rawOf(params));
        return terminalRow(address, { labels: rawOf(rawOf(params)["labels"]) });
      }
      if (method === "terminal.get") {
        const [address, seen] = find(params);
        return terminalRow(address, { state: seen.state });
      }
      if (method === "terminal.read") {
        return { complete: true, how: "screen", text: find(params)[1].text };
      }
      if (method === "terminal.kill") {
        const [address, seen] = find(params);
        kills.push(address);
        seen.state = "finished";
        return terminalRow(address, { state: "finished" });
      }
      throw coreError("hc_error", `the fake core has no ${method}`);
    }),
  );
  return { hc, runs, kills, terminals };
};

export type Asked = { readonly session: string; readonly request: PtyRequest };

/** A dial whose recorders are functions the test installs per session. */
export const scriptedDial = () => {
  const asked: Asked[] = [];
  const recorders = new Map<string, (request: PtyRequest) => Raw>();
  const dial: Dial = async (session, request) => {
    asked.push({ session, request });
    return recorders.get(session)?.(request);
  };
  return { dial, asked, recorders };
};

export type FallbackCall = { readonly op: string; readonly args: unknown };

export const fallbackOps = () => {
  const calls: FallbackCall[] = [];
  const answer =
    (op: string) =>
    async (args: unknown): Promise<unknown> => {
      calls.push({ op, args });
      return { fellBackTo: op };
    };
  const ops: Pick<TerminalOps, "write_stdin" | "wait_for_command" | "kill_terminal"> = {
    write_stdin: answer("write_stdin"),
    wait_for_command: answer("wait_for_command"),
    kill_terminal: answer("kill_terminal"),
  };
  return { ops, calls };
};

/** Leaves the final snapshot a recorder writes when its program ended. */
export const endedRecording = (
  roots: Roots,
  session: string,
  output: string,
  lifecycle: TerminalLifecycle,
  start?: string,
): void => {
  const bytes = new TextEncoder().encode(output);
  const final = {
    lifecycle,
    view: viewOf(bytes, new Uint8Array(0), bytes.byteLength),
    timing: { startedAtMs: 1_000, elapsedMs: 20 },
  };
  writeFinalSnapshot(roots, session, session, final, start);
};

export const frameReply = (session: string, output: string, more: Raw = {}): Raw => ({
  ok: true,
  kind: "frame",
  result: {
    handleId: session,
    output,
    state: "running",
    lifecycle: { state: "running", stdinOpen: true, outputClosed: false },
    lastSeq: output.length,
    truncated: false,
    omittedBytes: 0,
    totalBytes: output.length,
    startedAtMs: 1_000,
    elapsedMs: 5,
    ...more,
  },
});
