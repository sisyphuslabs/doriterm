import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import type { Clock } from "../endpoint/clock.ts";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { ptyPaths, type Roots } from "../endpoint/pty/paths.ts";
import { recorderDial } from "../endpoint/terminal-ops-dial.ts";
import { passingClock } from "./support/terminal-ops-fakes.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const still: Clock = { now: () => 0, after: () => () => {} };

type Behavior = "answer" | "close" | "silent";

const recorderAt = (roots: Roots, session: string, behavior: Behavior) => {
  const paths = ptyPaths(roots, session);
  mkdirSync(paths.socketsDir, { recursive: true });
  const seen: string[] = [];
  const listener = Bun.listen({
    unix: paths.socket,
    socket: {
      data: (socket, chunk) => {
        seen.push(new TextDecoder().decode(chunk));
        if (behavior === "answer") socket.write('{"ok":true,"kind":"kill","result":{}}\n');
        if (behavior === "close") socket.end();
      },
    },
  });
  return { seen, stop: () => listener.stop(true) };
};

const rootsHere = (): Roots => ({ state: scratchDir(), sockets: socketDir() });

test("a recorder that answers gives its reply line; the request goes as one JSON line", async () => {
  const roots = rootsHere();
  const recorder = recorderAt(roots, "t1", "answer");
  try {
    expect(await recorderDial(roots, still)("t1", { kind: "kill" })).toEqual({
      ok: true,
      kind: "kill",
      result: {},
    });
    expect(recorder.seen.join("")).toBe('{"kind":"kill"}\n');
  } finally {
    recorder.stop();
  }
});

test("no socket, or a recorder that closes before it answers, is nothing answering", async () => {
  const roots = rootsHere();
  expect(await recorderDial(roots, still)("t2", { kind: "kill" })).toBeUndefined();
  const recorder = recorderAt(roots, "t3", "close");
  try {
    expect(await recorderDial(roots, still)("t3", { kind: "kill" })).toBeUndefined();
  } finally {
    recorder.stop();
  }
});

test("a recorder that keeps silent past the budget fails terminal_error", async () => {
  const roots = rootsHere();
  const recorder = recorderAt(roots, "t4", "silent");
  try {
    const failed = await recorderDial(
      roots,
      passingClock().clock,
      5,
    )("t4", { kind: "kill" }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(TerminalInvokeError);
    expect(failed).toMatchObject({
      code: "terminal_error",
      message: "the recorder of t4 gave no reply within 5 ms",
    });
  } finally {
    recorder.stop();
  }
});
