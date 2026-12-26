import { describe, expect, test } from "bun:test";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { COMMAND_STATES } from "../endpoint/pty/lifecycle.ts";
import type { Roots } from "../endpoint/pty/paths.ts";
import { recordedTerminalOps } from "../endpoint/terminal-ops.ts";
import { rawOf, text, type Raw } from "../src/json.ts";
import { recorderLine, START_BOUND_MS } from "../endpoint/terminal-ops-start.ts";
import {
  BUN,
  endedRecording,
  fakeCore,
  fallbackOps,
  frameReply,
  freshRoots,
  MAIN,
  passingClock,
  scriptedDial,
} from "./support/terminal-ops-fakes.ts";

type Core = ReturnType<typeof fakeCore>;
type Hook = (address: string, roots: Roots, terminals: Core["terminals"], start: string) => void;

/** The name exec_command gave a start, as its recorder reads it from the line. */
const startIn = (params: Raw | undefined): string =>
  / --start (\S+) /.exec(text(rawOf(params), "line") ?? "")?.[1] ?? "";

const setup = (hook: Hook = () => {}) => {
  const roots = freshRoots();
  const core: Core = fakeCore((address, params) =>
    hook(address, roots, core.terminals, startIn(params)),
  );
  const script = scriptedDial();
  const time = passingClock();
  const ops = recordedTerminalOps({
    hc: core.hc,
    roots,
    bun: BUN,
    main: MAIN,
    clock: time.clock,
    dial: async (session, request) => {
      const reply = await script.dial(session, request);
      return reply && { start: startIn(core.runs.at(-1)), ...reply };
    },
    fallback: fallbackOps().ops,
  });
  return { roots, core, script, time, ops };
};

const failure = async (work: Promise<unknown>): Promise<TerminalInvokeError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof TerminalInvokeError) return error;
    throw error;
  }
  throw new Error("the operation did not fail");
};

describe("exec_command starts the recorder in a new hc terminal", () => {
  test("the line runs main.ts pty under the terminal's own id, with the command quoted for sh -c", () => {
    expect(recorderLine(BUN, MAIN, "s-1", "printf 'a b'")).toBe(
      `exec '/opt/bun dir/bun' '/opt/tree/endpoint/main.ts' pty "$HC_TERMINAL_ID" --start s-1 -- sh -c 'printf '\\''a b'\\'''`,
    );
  });

  test("terminal.run gets the line, the workdir and a terminal that outlives the call and removes itself", async () => {
    const { core, script, ops } = setup();
    script.recorders.set("t7", () => frameReply("t7", "hi\r\n"));
    const first = await ops.exec_command({ cmd: "echo hi", workdir: "/srv" });
    expect(core.runs).toEqual([
      {
        line: recorderLine(BUN, MAIN, startIn(core.runs[0]), "echo hi"),
        cwd: "/srv",
        no_parent: true,
        no_notify: true,
        outlive_parent: true,
        rm: true,
        labels: { "herdr-bunshin": "pty" },
      },
    ]);
    expect(first).toMatchObject({ handleId: "t7", output: "hi\r\n" });
    expect(script.asked).toEqual([
      { session: "t7", request: { kind: "frame", until: COMMAND_STATES } },
    ]);
  });

  test("with no output yet the first frame waits for a change up to the yield", async () => {
    const { script, ops } = setup();
    let looks = 0;
    for (const session of ["t7", "t8"]) {
      script.recorders.set(session, (request) =>
        request.kind === "frame" && request.until !== undefined
          ? frameReply(session, "")
          : frameReply(session, `late${String(++looks)}`),
      );
    }
    expect(await ops.exec_command({ command: "sleep 1" })).toMatchObject({ output: "late1" });
    await ops.exec_command({ cmd: "sleep 1", yield_ms: 10 });
    expect(
      script.asked.filter(({ request }) => request.kind === "frame" && request.until === undefined),
    ).toEqual([
      { session: "t7", request: { kind: "frame", yieldMs: 10_000, lastSeq: 0 } },
      { session: "t8", request: { kind: "frame", yieldMs: 250, lastSeq: 0 } },
    ]);
  });

  test("a command that ended before the first look answers its whole output from the snapshot", async () => {
    const exited = { state: "exited", exitCode: 0, stdinOpen: false, outputClosed: true } as const;
    const { ops } = setup((address, roots, _terminals, start) =>
      endedRecording(roots, address, "fast\n", exited, start),
    );
    expect(await ops.exec_command({ cmd: "echo fast" })).toMatchObject({
      handleId: "t7",
      output: "fast\n",
      state: "completed",
      exitCode: 0,
    });
  });
});

test("what an earlier recorder left under the same terminal id is never the new command's answer", async () => {
  const exited = { state: "exited", exitCode: 0, stdinOpen: false, outputClosed: true } as const;
  const { script, ops } = setup((address, roots) =>
    endedRecording(roots, address, "old snapshot\n", exited, "earlier"),
  );
  const answers = [{ ...frameReply("t7", "old recorder\n"), start: "earlier" }];
  script.recorders.set("t7", () => answers.shift() ?? frameReply("t7", "mine\n"));

  expect(await ops.exec_command({ cmd: "echo mine" })).toMatchObject({ output: "mine\n" });
});

describe("a recorder that does not come up", () => {
  test("one that never answers is killed and fails terminal_error at the bound", async () => {
    const { core, ops, time } = setup();
    const failed = await failure(ops.exec_command({ cmd: "true" }));
    expect([failed.code, failed.message]).toEqual([
      "terminal_error",
      `the recorder of t7 did not answer within ${START_BOUND_MS} ms`,
    ]);
    expect(core.kills).toEqual(["t7"]);
    expect(time.now()).toBeGreaterThanOrEqual(START_BOUND_MS);
    expect(time.now()).toBeLessThan(START_BOUND_MS + 100);
  });

  test("a terminal that ended first fails terminal_error with what it printed", async () => {
    const { core, ops } = setup((address, _roots, terminals) => {
      queueMicrotask(() =>
        terminals.set(address, { state: "finished", text: "sh: bun: not found\n" }),
      );
    });
    const failed = await failure(ops.exec_command({ cmd: "true" }));
    expect([failed.code, failed.message]).toEqual([
      "terminal_error",
      "the recorder of t7 ended before it answered: sh: bun: not found",
    ]);
    expect(core.kills).toEqual([]);
  });

  test("bad arguments fail before any terminal starts", async () => {
    const { core, ops } = setup();
    expect((await failure(ops.exec_command({}))).message).toBe(
      "exec_command requires cmd or command",
    );
    expect((await failure(ops.exec_command({ cmd: 4 }))).message).toBe("cmd must be a string");
    expect((await failure(ops.exec_command({ cmd: "  " }))).code).toBe("empty_command");
    expect((await failure(ops.exec_command([]))).code).toBe("malformed_input");
    expect(core.runs).toEqual([]);
  });
});
