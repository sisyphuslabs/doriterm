import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ptyPaths } from "../endpoint/pty/paths.ts";
import { readFinalFrame } from "../endpoint/pty/snapshot.ts";
import { ask, readUntil, startRecorder, stopRecorder as stop } from "./support/pty-client.ts";
import { scratchDir, socketDir, startGroup } from "./support/scratch.ts";

test("trailing spaces, an empty line and a carriage-return rewrite come back byte for byte", async () => {
  const recorder = await startRecorder("bytes", [
    "/bin/sh",
    "-c",
    "printf 'trail   \\n\\nold\\rnew\\nEND'; read line",
  ]);
  try {
    expect(statSync(recorder.paths.socket).mode & 0o777).toBe(0o600);
    const recorded = await readUntil(recorder.paths.socket, "END");
    expect(recorded).toBe("trail   \r\n\r\nold\rnew\r\nEND");
    const killed = await ask(recorder.paths.socket, { kind: "kill" });
    expect(killed["result"]).toMatchObject({ state: "task-failed", reason: "killed" });
    expect(await recorder.proc.exited).toBe(137);
    const copied = recorder.proc.stdout;
    if (!(copied instanceof ReadableStream)) throw new Error("the recorder's stdout is not piped");
    expect(await new Response(copied).text()).toBe(recorded);
  } finally {
    await stop(recorder);
  }
});

test("two bytes written without a newline reach a program that counts its input", async () => {
  const recorder = await startRecorder("count", [
    "/bin/sh",
    "-c",
    "stty -icanon -echo min 1; printf READY; head -c 2 | wc -c | tr -d ' '",
  ]);
  try {
    await readUntil(recorder.paths.socket, "READY");
    // The bytes end the program, so the write's own lifecycle may already read exited; its
    // stdinEffect is what says they were taken (#57).
    const wrote = await ask(recorder.paths.socket, {
      kind: "write",
      data: "ab",
      expectActivityMs: 5_000,
    });
    expect(wrote).toMatchObject({
      ok: true,
      result: { stdinEffect: { acceptedBytes: 2, observed: true } },
    });
    expect(await recorder.proc.exited).toBe(0);
    expect(readFinalFrame(recorder.roots, "count", {})).toMatchObject({
      state: "completed",
      exitCode: 0,
      output: "READY2\r\n",
    });
  } finally {
    await stop(recorder);
  }
});

test.each(["SIGHUP", "SIGTERM"] as const)(
  "%s to the recorder ends its program and keeps the output",
  async (signal) => {
    const recorder = await startRecorder("closed", ["/bin/sh", "-c", "echo result; read line"]);
    await readUntil(recorder.paths.socket, "result");

    recorder.proc.kill(signal);

    expect(await recorder.proc.exited).toBe(137);
    expect(readFinalFrame(recorder.roots, "closed", {})).toMatchObject({
      output: "result\r\n",
      state: "task-failed",
      reason: "killed",
    });
    expect(existsSync(recorder.paths.socket)).toBe(false);
  },
);

test("a snapshot that cannot be written costs neither the exit code nor the clean-up", async () => {
  const recorder = await startRecorder("full", ["/bin/sh", "-c", "read line; exit 3"]);
  // A file where the folder belongs stands in for a full disk.
  mkdirSync(dirname(recorder.paths.snapshotsDir), { recursive: true });
  writeFileSync(recorder.paths.snapshotsDir, "");

  await ask(recorder.paths.socket, { kind: "write", data: "\n" });

  expect(await recorder.proc.exited).toBe(3);
  expect(existsSync(recorder.paths.socket)).toBe(false);
});

// A recorder whose program ended stops listening before its socket file is gone; a stop in that
// window waits for the recorder to leave instead of failing on the refused connection (#57).
test("stopping a recorder whose socket no longer listens waits for it to end", async () => {
  const roots = { state: join(scratchDir(), "state"), sockets: socketDir() };
  const paths = ptyPaths(roots, "closing");
  mkdirSync(paths.socketsDir, { recursive: true, mode: 0o700 });
  const listened = join(roots.sockets, "listened.sock");
  const listener = Bun.listen({ unix: listened, socket: { data() {} } });
  linkSync(listened, paths.socket);
  listener.stop(true);
  const proc = startGroup(["/bin/sh", "-c", "read line"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });

  const stopping = stop({ proc, session: "closing", roots, paths }).then(
    () => "stopped",
    (error: unknown) => error,
  );
  proc.kill("SIGTERM");

  expect(await stopping).toBe("stopped");
  expect(proc.signalCode).toBe("SIGTERM");
});

test("after the program ended its final snapshot answers frames and the socket is gone", async () => {
  const recorder = await startRecorder("final", ["/bin/sh", "-c", "printf 'done\\n'; exit 3"]);
  try {
    expect(await recorder.proc.exited).toBe(3);
    expect(existsSync(recorder.paths.socket)).toBe(false);
    expect(existsSync(recorder.paths.socketTemp)).toBe(false);
    expect(existsSync(recorder.paths.snapshotTemp)).toBe(false);
    expect(readFinalFrame(recorder.roots, "final", {})).toMatchObject({
      handleId: "final",
      output: "done\r\n",
      state: "completed",
      exitCode: 3,
      lastSeq: 6,
      totalBytes: 6,
      lifecycle: { state: "exited", exitCode: 3, stdinOpen: false },
    });
    expect(readFinalFrame(recorder.roots, "final", { lastSeq: 4 })?.output).toBe("\r\n");
  } finally {
    await stop(recorder);
  }
});
