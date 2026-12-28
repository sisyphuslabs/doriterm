import { afterEach, describe, expect, test } from "bun:test";
import { controlSocketPathLimit, controlSocketPathProblem } from "@doriface/host/control-socket-path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadHostIdentity } from "../../host/src/state/host-keys.ts";
import { stateDirWithSocketLength } from "../../host/src/testing/socket-path.ts";
import { LocalHostStartError } from "../src/main/local-host.ts";
import { startOwnHost } from "../src/main/own-host.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const endpoint = { url: "ws://127.0.0.1:52011/v1/hc", token: "t0k" };

function computer(
  start: () => Promise<typeof endpoint> = async () => endpoint,
  service = false,
  /** Windows asks through this program first. */
  windows?: { file: string; args: string[] },
) {
  const dir = mkdtempSync(join(tmpdir(), "dd-own-"));
  dirs.push(dir);
  const seen = { starts: 0, logs: [] as string[] };
  const host = {
    command: windows ?? { file: "never-started", args: [] },
    stateDir: () => dir,
    startWithoutOffer: () => {
      seen.starts += 1;
      return start();
    },
  };
  return {
    dir,
    seen,
    ask: (...hostIds: string[]) =>
      startOwnHost(
        hostIds,
        host,
        () => service,
        (line) => seen.logs.push(line),
        windows === undefined ? undefined : "win32",
      ),
  };
}

const failing = (code: string) =>
  computer(() => Promise.reject(new LocalHostStartError({ code, message: code, details: code })));

describe("startOwnHost: the host of an app that is paired with its own computer (#5208)", () => {
  test("this computer's own host, which does not run, is started", async () => {
    const { dir, seen, ask } = computer();
    const { hostId } = loadHostIdentity(dir);
    expect(await ask("another", hostId)).toEqual({ ...endpoint, hostId });
    expect(seen.starts).toBe(1);
  });

  test("another machine's host is not this app's to start", async () => {
    const { dir, seen, ask } = computer();
    loadHostIdentity(dir);
    const other = computer();
    expect(await ask(loadHostIdentity(other.dir).hostId)).toBeUndefined();
    expect(seen.starts).toBe(0);
  });

  test("a computer with no host identity, or one that cannot be read, starts nothing", async () => {
    const { dir, seen, ask } = computer();
    const { hostId } = loadHostIdentity(computer().dir);
    expect(await ask(hostId)).toBeUndefined();
    expect(seen.logs).toEqual([]);
    writeFileSync(join(dir, "host-keys.json"), "{", { mode: 0o600 });
    expect(await ask(hostId)).toBeUndefined();
    expect(seen).toMatchObject({ starts: 0, logs: [expect.stringContaining("cannot be read")] });
  });

  test("a host that runs already, as a service does, is left alone", async () => {
    const { dir, seen, ask } = computer();
    const { hostId } = loadHostIdentity(dir);
    const service = Bun.listen({
      unix: join(dir, "host.sock"),
      socket: { data: (socket) => void socket.end('{"ok":true,"result":{"state":"none"}}\n') },
    });
    try {
      expect(await ask(hostId)).toBeUndefined();
    } finally {
      service.stop(true);
    }
    expect(seen.starts).toBe(0);
  });

  test("a service's host is left to the service, also while it is not up yet", async () => {
    const { dir, seen, ask } = computer(undefined, true);
    expect(await ask(loadHostIdentity(dir).hostId)).toBeUndefined();
    expect(seen.starts).toBe(0);
  });

  test("a host that turns out to run is left alone too; any other failure is the start's own", async () => {
    const running = failing("already-running");
    expect(await running.ask(loadHostIdentity(running.dir).hostId)).toBeUndefined();
    const broken = failing("hc-binary-missing");
    await expect(broken.ask(loadHostIdentity(broken.dir).hostId)).rejects.toThrow("hc-binary-missing");
  });

  test("on Windows, when nobody can say whether a host runs, the start goes on and finds out itself (#5370)", async () => {
    const failed = { file: process.execPath, args: ["-e", "process.exit(1)"] };
    const alone = computer(undefined, false, failed);
    const { hostId } = loadHostIdentity(alone.dir);
    expect(await alone.ask(hostId)).toEqual({ ...endpoint, hostId });
    const beside = computer(
      () => Promise.reject(new LocalHostStartError({ code: "already-running", message: "", details: "" })),
      false,
      failed,
    );
    expect(await beside.ask(loadHostIdentity(beside.dir).hostId)).toBeUndefined();
    expect(beside.seen.starts).toBe(1);
  });

  test("on Windows, a host that answers is left alone, a refusal too", async () => {
    for (const line of ['{"ok":true,"result":{"state":"none"}}', '{"ok":false,"error":"refused"}']) {
      const { dir, seen, ask } = computer(undefined, false, {
        file: process.execPath,
        args: ["-e", `console.log(${JSON.stringify(line)})`],
      });
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other
      expect(await ask(loadHostIdentity(dir).hostId)).toBeUndefined();
      expect(seen.starts).toBe(0);
    }
  });

  test("a state folder whose socket path is too long names the same limit and remedy as the host log (#5390)", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const long = stateDirWithSocketLength(limit + 1);
    dirs.push(long.base);
    const { hostId } = loadHostIdentity(long.dir);
    let starts = 0;
    const host = {
      command: { file: "never-started", args: [] },
      stateDir: () => long.dir,
      startWithoutOffer: () => {
        starts += 1;
        return Promise.resolve(endpoint);
      },
    };
    const problem = controlSocketPathProblem(long.dir);
    if (problem === undefined) throw new Error("expected a socket path problem");
    const failure = await startOwnHost(
      [hostId],
      host,
      () => false,
      () => undefined,
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LocalHostStartError);
    if (failure instanceof LocalHostStartError) {
      expect(failure.failure.code).toBe("state-path-too-long");
      expect(failure.failure.message).toBe(problem.cause);
      expect(failure.failure.details).toBe(problem.message);
    }
    expect(starts).toBe(0);
  });
});
