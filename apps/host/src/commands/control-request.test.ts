import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTROL_REQUEST, controlSocketPath, NO_HOST_LINE } from "../control-socket-path.ts";
import { type ControlHandler, type ControlListener, listenControl } from "../control.ts";

/** Windows CI names the compiled host here, the program the app ships. */
const PROGRAM = process.env["DORIFACE_TEST_HOST_EXE"] ?? "";
const command = PROGRAM === "" ? [process.execPath, join(import.meta.dir, "..", "cli.ts")] : [PROGRAM];

let dir = "";
let listener: ControlListener | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-5370-"));
});
afterEach(() => {
  listener?.stop();
  listener = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const listen = (handle: ControlHandler, allowed = true): void => {
  const peer = allowed ? {} : { peer: () => ({ allowed: false as const, reason: "another user" }) };
  listener = listenControl(dir, handle, { ...peer, log: () => undefined });
};

const start = () => Bun.spawn([...command, CONTROL_REQUEST, dir], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });

/** Asks as the app does: stdin stays open until the answer is there. */
async function ask(line: string): Promise<{ readonly out: string; readonly err: string; readonly code: number }> {
  const child = start();
  child.stdin.write(`${line}\n`);
  await child.stdin.flush();
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out: out.trimEnd(), err, code };
}

test("hands one request to the running host and prints its reply, a long one whole", async () => {
  const name = "ü".repeat(200_000);
  listen((request) => Promise.resolve({ op: request.op, name }));
  const { out, code } = await ask('{"op":"pair-state"}');
  expect(JSON.parse(out)).toEqual({ ok: true, result: { op: "pair-state", name } });
  expect(code).toBe(0);
});

test("a refused caller is told so, never that no host runs", async () => {
  listen(() => Promise.resolve(null), false);
  expect(JSON.parse((await ask('{"op":"pair-state"}')).out)).toMatchObject({ ok: false });
});

test("says that no host runs when nobody listens, also beside the socket file a killed host left", async () => {
  expect(await ask('{"op":"pair-state"}')).toEqual({ out: NO_HOST_LINE, err: "", code: 0 });
  const left = Bun.spawn(
    [
      process.execPath,
      "-e",
      `Bun.listen({ unix: ${JSON.stringify(controlSocketPath(dir))}, socket: { data() {} } }); console.log("up"); setInterval(() => {}, 1e3)`,
    ],
    { stdout: "pipe" },
  );
  await left.stdout.getReader().read();
  left.kill("SIGKILL");
  await left.exited;
  expect(await ask('{"op":"pair-state"}')).toEqual({ out: NO_HOST_LINE, err: "", code: 0 });
});

// In one trial on Windows, denying the socket's owner, an administrator, did not keep that user out (#5370).
const POSIX = process.platform !== "win32";
test.skipIf(!POSIX)(
  "a running host whose socket this user may not open is a failure, not a host that does not run",
  async () => {
    listen(() => Promise.resolve(null));
    chmodSync(controlSocketPath(dir), 0);
    const { out, err, code } = await ask('{"op":"pair-state"}');
    expect({ out, err }).toEqual({ out: "", err: expect.stringContaining("host.sock could not be opened (EACCES)") });
    expect(code).not.toBe(0);
  },
);

test.skipIf(!POSIX)("asks nobody through a state folder that others can enter", async () => {
  const handled: string[] = [];
  listen(({ op }) => {
    handled.push(op);
    return Promise.resolve(null);
  });
  chmodSync(dir, 0o755);
  const { out, err, code } = await ask('{"op":"pair-state"}');
  expect({ out, err }).toEqual({ out: "", err: expect.stringContaining("closed to others (mode 0700)") });
  expect(code).not.toBe(0);
  expect(handled).toEqual([]);
});

test("ends when the app that asked is gone, and the host hears it", async () => {
  const heard = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  listen((_request, closed) => {
    closed.addEventListener("abort", () => heard.resolve(), { once: true });
    asked.resolve();
    return new Promise(() => undefined);
  });
  const child = start();
  child.stdin.write('{"op":"mesh-pending"}\n');
  await child.stdin.flush();
  await asked.promise;
  child.stdin.end();
  expect(await child.exited).not.toBe(0);
  await heard.promise;
});
