import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ControlListener, controlSocketPath, listenControl, requestControl } from "./control.ts";
import { sameUserOnly } from "./peer-credentials.ts";

const POSIX = process.platform !== "win32";
/** A real second user on Linux: `nobody`, through passwordless sudo, as CI runners and the fleet's Linux boxes have. */
const SECOND_USER =
  process.platform === "linux" &&
  Bun.spawnSync(["sudo", "-n", "-u", "nobody", "python3", "-c", ""], { stdout: "ignore", stderr: "ignore" })
    .exitCode === 0;
let dir: string;
const listeners: ControlListener[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-peer-"));
  if (POSIX) chmodSync(dir, 0o700);
});
afterEach(() => {
  for (const listener of listeners.splice(0)) listener.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** Sends one request line and resolves with everything the host wrote before it closed the connection. */
async function exchange(line: string): Promise<string> {
  const closed = Promise.withResolvers<string>();
  let text = "";
  const socket = await Bun.connect({
    unix: controlSocketPath(dir),
    socket: {
      data(_, chunk) {
        text += chunk.toString();
      },
      close() {
        closed.resolve(text);
      },
    },
  });
  socket.write(line);
  return Promise.race([
    closed.promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the host never answered")), 2000)),
  ]);
}

describe("sameUserOnly (#4079)", () => {
  test("allows the host's own user and refuses another user, naming both", () => {
    const check = sameUserOnly((fd) => (fd === 1 ? 501 : 502), 501);
    expect(check(1)).toEqual({ allowed: true });
    expect(check(2)).toEqual({ allowed: false, reason: "the caller runs as user 502, not this host's user 501" });
  });

  test("refuses a caller whose user cannot be read", () => {
    const check = sameUserOnly((): number => {
      throw new Error("getsockopt(SO_PEERCRED) failed");
    }, 501);
    expect(check(3)).toEqual({
      allowed: false,
      reason: "the caller's user could not be read (getsockopt(SO_PEERCRED) failed)",
    });
  });
});

describe("host.sock takes requests only from the host's own user (#4079)", () => {
  test("a caller of another user is refused and logged, and its request never reaches the host", async () => {
    const handled: string[] = [];
    const logged: string[] = [];
    listeners.push(
      listenControl(
        dir,
        (request) => {
          handled.push(request.op);
          return Promise.resolve({ state: "none" });
        },
        {
          peer: () => ({ allowed: false, reason: "the caller runs as user 502, not this host's user 501" }),
          log: (line) => logged.push(line),
        },
      ),
    );
    const reply = await exchange(`${JSON.stringify({ op: "pair-offer" })}\n`);
    expect(JSON.parse(reply)).toEqual({
      ok: false,
      error: "refused: this host takes control requests only from its own user",
    });
    expect(handled).toEqual([]);
    expect(logged).toEqual([
      "control: refused a connection on host.sock: the caller runs as user 502, not this host's user 501",
    ]);
  });

  test("the host's own user is read from the kernel and its pair-offer is answered", async () => {
    const logged: string[] = [];
    listeners.push(listenControl(dir, () => Promise.resolve({ state: "none" }), { log: (line) => logged.push(line) }));
    expect(await requestControl(dir, { op: "pair-offer" })).toEqual({ state: "none" });
    expect(logged).toEqual([]);
  });

  test.skipIf(!POSIX)("the socket is the owner's alone, and a state dir others can enter is refused", () => {
    listeners.push(listenControl(dir, () => Promise.resolve(null)));
    expect(statSync(controlSocketPath(dir)).mode & 0o777).toBe(0o600);
    listeners.splice(0).forEach((listener) => listener.stop());
    chmodSync(dir, 0o755);
    expect(() => listenControl(dir, () => Promise.resolve(null))).toThrow(/closed to others \(mode 0700\)/);
  });

  test.skipIf(!POSIX)("a link in host.sock's place is refused", async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "dh-other-"));
    const handled: string[] = [];
    listeners.push(
      listenControl(elsewhere, (request) => {
        handled.push(request.op);
        return Promise.resolve({ state: "none" });
      }),
    );
    symlinkSync(controlSocketPath(elsewhere), controlSocketPath(dir));
    await expect(requestControl(dir, { op: "pair-offer" })).rejects.toThrow("not this user's own socket");
    expect(handled).toEqual([]);
    // The host itself replaces the link by its own socket and never answers through it.
    listeners.push(listenControl(dir, () => Promise.resolve({ state: "expired" })));
    expect(await requestControl(dir, { op: "pair-offer" })).toEqual({ state: "expired" });
    listeners.splice(0).forEach((listener) => listener.stop());
    rmSync(elsewhere, { recursive: true, force: true });
  });

  test.skipIf(!POSIX)("a link to the state dir is followed, and what it leads to is judged", async () => {
    const link = `${dir}-link`;
    symlinkSync(dir, link);
    try {
      listeners.push(listenControl(link, () => Promise.resolve({ state: "none" })));
      expect(await requestControl(link, { op: "pair-state" })).toEqual({ state: "none" });
      chmodSync(dir, 0o755);
      await expect(requestControl(link, { op: "pair-state" })).rejects.toThrow(/closed to others \(mode 0700\)/);
      listeners.splice(0).forEach((listener) => listener.stop());
      expect(() => listenControl(link, () => Promise.resolve(null))).toThrow(/closed to others \(mode 0700\)/);
    } finally {
      rmSync(link, { force: true });
    }
  });

  test.skipIf(!POSIX)("a folder everyone may write to, above the state dir or above the link to it, is refused", () => {
    const state = join(dir, "open", "state");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    const elsewhere = join(dir, "state");
    mkdirSync(elsewhere, { mode: 0o700 });
    symlinkSync(elsewhere, join(dir, "open", "link"));
    chmodSync(join(dir, "open"), 0o777);
    for (const path of [state, join(dir, "open", "link")])
      expect(() => listenControl(path, () => Promise.resolve(null))).toThrow("anyone can replace the state dir");
    chmodSync(join(dir, "open"), 0o1777);
    listeners.push(listenControl(state, () => Promise.resolve(null)));
  });

  // The case #4079 is about: the dir and socket were opened up after the host started, and another user reaches it.
  test.skipIf(!SECOND_USER)(
    "another real user who reaches the socket is refused by the kernel's peer uid",
    async () => {
      // The test run keeps tmpdir() in a folder only this user can enter, so the other user's way in starts at /tmp.
      rmSync(dir, { recursive: true, force: true });
      dir = mkdtempSync("/tmp/dh-peer-");
      chmodSync(dir, 0o700);
      const handled: string[] = [];
      const logged: string[] = [];
      listeners.push(
        listenControl(
          dir,
          (request) => {
            handled.push(request.op);
            return Promise.resolve({ state: "none" });
          },
          { log: (line) => logged.push(line) },
        ),
      );
      chmodSync(dir, 0o711);
      chmodSync(controlSocketPath(dir), 0o666);
      // The host may refuse and close before the request goes out, so a failed send is expected; the reply is still read.
      const client = [
        "import socket, sys",
        "s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])",
        'try: s.sendall(b\'{"op":"pair-offer"}\\n\')',
        "except OSError: pass",
        "data = b''",
        "while True:",
        "    try: chunk = s.recv(4096)",
        "    except OSError: break",
        "    if not chunk: break",
        "    data += chunk",
        "sys.stdout.write(data.decode())",
      ].join("\n");
      const other = Bun.spawn(["sudo", "-n", "-u", "nobody", "python3", "-c", client, controlSocketPath(dir)], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const [reply, errors, exitCode] = await Promise.all([
        new Response(other.stdout).text(),
        new Response(other.stderr).text(),
        other.exited,
      ]);
      expect({ exitCode, errors }).toEqual({ exitCode: 0, errors: "" });
      expect(JSON.parse(reply)).toEqual({
        ok: false,
        error: "refused: this host takes control requests only from its own user",
      });
      expect(handled).toEqual([]);
      expect(logged).toEqual([
        `control: refused a connection on host.sock: the caller runs as user 65534, not this host's user ${String(process.getuid?.())}`,
      ]);
    },
  );
});
