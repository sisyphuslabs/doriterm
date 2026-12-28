import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_RELAY_URL, generateX25519 } from "@doriface/crypto";
import { controlSocketPathLimit, controlSocketPathProblem } from "@doriface/host/control-socket-path";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHcSession, type HcSession } from "../../host/src/testing/hc-session.ts";
import { deviceIdOf, DeviceStore } from "../../host/src/state/devices.ts";
import { loadHostIdentity } from "../../host/src/state/host-keys.ts";
import { stateDirWithSocketLength } from "../../host/src/testing/socket-path.ts";
import { createHostOwner } from "../src/main/host-owner.ts";
import { LocalHost, LocalHostStartError } from "../src/main/local-host.ts";
import { isMeshJoinAnswer } from "../src/shared/mesh-join.ts";
import { isMeshRevokeAnswer } from "../src/shared/mesh-revoke.ts";

const cli = join(import.meta.dir, "..", "..", "host", "src", "cli.ts");
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  await cleanups
    .splice(0)
    .toReversed()
    .reduce<Promise<void>>((chain, cleanup) => chain.then(() => cleanup()), Promise.resolve());
});

function makeStateDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  chmodSync(dir, 0o700);
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startServiceHost(stateDir: string, session: HcSession) {
  const env = { ...session.env, DORIFACE_HOST_STATE_DIR: stateDir };
  const service = Bun.spawn(
    [process.execPath, cli, "--listen", "127.0.0.1:0", "--relay", DEFAULT_RELAY_URL, "--hc", session.hc],
    { env, stderr: "pipe" },
  );
  const reader = service.stderr.getReader();
  const decoder = new TextDecoder();
  let stderrText = "";
  while (!/listening on/.test(stderrText)) {
    // oxlint-disable-next-line no-await-in-loop -- reads host stderr until the deterministic ready line
    const { value, done } = await reader.read();
    if (done) throw new Error(`service host exited before listening:\n${stderrText}`);
    stderrText += decoder.decode(value, { stream: true });
  }
  const stopAndReadLog = async (): Promise<string> => {
    if (service.exitCode === null) service.kill("SIGTERM");
    await service.exited;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- drains remaining stderr after service exit
      const { value, done } = await reader.read();
      if (done) break;
      stderrText += decoder.decode(value, { stream: true });
    }
    return stderrText + decoder.decode();
  };
  cleanups.push(async () => {
    if (service.exitCode === null) {
      service.kill("SIGTERM");
      await service.exited;
    }
  });
  return { env, stopAndReadLog };
}

function listenStubControl(stateDir: string, answer: (request: Record<string, unknown>) => unknown): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      let buffer = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        const end = buffer.indexOf("\n");
        if (end === -1) return;
        const parsed: unknown = JSON.parse(buffer.slice(0, end));
        const request: Record<string, unknown> =
          typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? Object.fromEntries(Object.entries(parsed))
            : {};
        socket.end(`${JSON.stringify(answer(request))}\n`);
      });
    });
    server.once("error", reject);
    server.listen(join(stateDir, "host.sock"), () => {
      cleanups.push(() => new Promise<void>((done) => server.close(() => done())));
      resolve(server);
    });
  });
}

describe("Settings owner surfaces against an already-running doriface-host service (#4668)", () => {
  test("lists and revokes paired devices, toggles MCP, and opens/polls pair offers without spawning a second host or leaking pair-offer", async () => {
    const session = createHcSession("doriface-desktop-4668");
    cleanups.push(() => session.dispose());
    const stateDir = makeStateDir("dh4668-svc-");
    const store = new DeviceStore(stateDir);
    const phone = store.add(generateX25519().publicKey, "Pixel Phone");
    const laptop = store.add(generateX25519().publicKey, "MacBook");
    const phoneId = deviceIdOf(phone);
    const laptopId = deviceIdOf(laptop);

    const { env, stopAndReadLog } = await startServiceHost(stateDir, session);
    const localHost = new LocalHost({
      command: { file: process.execPath, args: [cli] },
      hc: () => session.hc,
      cwd: tmpdir(),
      env,
      log: () => undefined,
      stateDir: () => stateDir,
    });
    cleanups.push(() => localHost.stop());
    const owner = createHostOwner(localHost);

    const listed = await owner.pairedDevices();
    expect(listed).toEqual({
      state: "listed",
      devices: [
        { name: "Pixel Phone", id: phoneId, pairedAt: phone.pairedAt },
        { name: "MacBook", id: laptopId, pairedAt: laptop.pairedAt },
      ],
    });

    const revoked = await owner.revokeDevice(phoneId);
    expect(revoked).toEqual({
      state: "revoked",
      device: { name: "Pixel Phone", id: phoneId, pairedAt: phone.pairedAt },
      devices: [{ name: "MacBook", id: laptopId, pairedAt: laptop.pairedAt }],
    });
    expect(await owner.revokeDevice(phoneId)).toEqual({
      state: "not-found",
      devices: [{ name: "MacBook", id: laptopId, pairedAt: laptop.pairedAt }],
    });

    expect(await owner.mcp("state")).toEqual({ state: "read", enabled: true, clients: [] });
    expect(await owner.mcp("off")).toEqual({ state: "read", enabled: false, clients: [] });
    expect(await owner.mcp("on")).toEqual({ state: "read", enabled: true, clients: [] });

    expect(await owner.pairOffer("state")).toEqual({ state: "none" });
    const opened = await owner.pairOffer("open");
    expect(opened.state).toBe("pending");
    if (opened.state !== "pending") throw new Error("expected pending offer");
    expect(opened.offer.hostId).toBe(loadHostIdentity(stateDir).hostId);
    const polled = await owner.pairOffer("state");
    expect(polled).toEqual(opened);

    expect(await owner.meshRevoke("alpha", undefined)).toEqual({ refused: "not-member" });

    expect(localHost.runningEndpoint()).toBeUndefined();
    const log = await stopAndReadLog();
    expect(log).not.toContain("control: pair-offer opened a single-use device offer for the desktop app");
    expect(log).not.toContain(opened.offer.code);
    expect(log).not.toContain(opened.offer.link.slice(opened.offer.link.indexOf("#")));
  });

  test("an older service host that answers unknown control request reports a plain-language reason without spawning a second host", async () => {
    const stateDir = makeStateDir("dh4668-old-");
    const seenOps: string[] = [];
    await listenStubControl(stateDir, (request) => {
      if (typeof request["op"] === "string") seenOps.push(request["op"]);
      return { ok: false, error: "unknown control request" };
    });
    let startCalls = 0;
    const owner = createHostOwner({
      startWithoutOffer: async () => {
        startCalls += 1;
        throw new Error("should not start a second host");
      },
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
    });

    const devices = await owner.pairedDevices();
    const revoke = await owner.revokeDevice("3FA94C0E");
    const pair = await owner.pairOffer("open");
    const mcp = await owner.mcp("state");

    expect(startCalls).toBe(0);
    expect(seenOps).toEqual(["devices-list", "device-revoke", "pair-open", "mcp-state"]);
    for (const answer of [devices, revoke, pair, mcp]) {
      expect(answer.state).toBe("unavailable");
      if (answer.state === "unavailable") {
        expect(answer.reason).toContain("too old");
        expect(answer.reason).not.toContain("already-running");
        expect(answer.reason).not.toContain("startup-error");
      }
    }
  });

  test("an older service host, whose offer does not say that it asks, shows no invite for an assistant or a phone", async () => {
    const stateDir = makeStateDir("dh-agent-old-");
    const offer = {
      code: "AB3K9XQZ",
      link: "doriface://pair#h=1&k=x",
      opens: "desktop",
      hostId: "h",
      fingerprint: "3FA9 4C0E",
      expiresAt: 1_800_000_000_000,
      slot: "registered",
      codeUsable: true,
    } as const;
    await listenStubControl(stateDir, () => ({ ok: true, result: { state: "pending", offer } }));
    const owner = createHostOwner({
      startWithoutOffer: () => Promise.reject(new Error("should not start a second host")),
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
    });
    const tooOld = { state: "unavailable", reason: expect.stringContaining("too old") };
    expect(await owner.pairOffer("open-agent")).toMatchObject(tooOld);
    expect(await owner.pairOffer("open")).toMatchObject(tooOld);
    expect(await owner.pairOffer("state")).toMatchObject(tooOld);
  });

  test("a stale host.sock falls through cleanly to starting the bundled host", async () => {
    const session = createHcSession("doriface-desktop-4668-stale");
    cleanups.push(() => session.dispose());
    const stateDir = makeStateDir("dh4668-stale-");
    // Bun.listen + stop(true) leaves the dead socket file on disk, reproducing a crashed host's stale host.sock.
    const stale = Bun.listen({ unix: join(stateDir, "host.sock"), socket: { data() {} } });
    stale.stop(true);

    const localHost = new LocalHost({
      command: { file: process.execPath, args: [cli] },
      hc: () => session.hc,
      cwd: tmpdir(),
      env: { ...session.env, DORIFACE_HOST_STATE_DIR: stateDir },
      log: () => undefined,
      stateDir: () => stateDir,
    });
    cleanups.push(() => localHost.stop());
    const owner = createHostOwner(localHost);

    expect(await owner.pairedDevices()).toEqual({ state: "listed", devices: [] });
    expect(localHost.runningEndpoint()).toBeDefined();
  });

  test("a real startup failure (missing hc with no running service) is still reported verbatim", async () => {
    const stateDir = makeStateDir("dh4668-missing-hc-");
    const missingHc = join(stateDir, "no-such-hc");
    const localHost = new LocalHost({
      command: { file: process.execPath, args: [cli] },
      hc: () => missingHc,
      cwd: tmpdir(),
      env: { ...process.env, DORIFACE_HOST_STATE_DIR: stateDir },
      log: () => undefined,
      stateDir: () => stateDir,
    });
    cleanups.push(() => localHost.stop());
    const owner = createHostOwner(localHost);

    const listed = await owner.pairedDevices();
    expect(listed.state).toBe("unavailable");
    if (listed.state === "unavailable") {
      expect(listed.reason).toContain("hc-binary-missing");
      expect(listed.reason).toContain(missingHc);
    }
  });

  test("a race where a service binds host.sock right after the probe retries control once without calling start()", async () => {
    const stateDir = makeStateDir("dh4668-race-");
    const phone = { name: "Race Phone", id: "3FA94C0E", pairedAt: "2026-12-22T06:00:00.000Z" };
    let plainStartCalls = 0;
    const owner = createHostOwner({
      startWithoutOffer: async () => {
        plainStartCalls += 1;
        await listenStubControl(stateDir, () => ({ ok: true, result: { devices: [phone] } }));
        throw new LocalHostStartError({
          code: "already-running",
          message: `another doriface-host is already running on ${stateDir}`,
          path: stateDir,
          details: `doriface-host exited before listening (code 8)`,
        });
      },
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
    });

    expect(await owner.pairedDevices()).toEqual({ state: "listed", devices: [phone] });
    expect(plainStartCalls).toBe(1);
  });

  test("a state folder whose socket path is too long says why on every owner surface instead of starting a host (#5390)", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const long = stateDirWithSocketLength(limit + 1);
    cleanups.push(() => rmSync(long.base, { recursive: true, force: true }));
    let starts = 0;
    const owner = createHostOwner({
      startWithoutOffer: async () => {
        starts += 1;
        throw new Error("should not start a host with an unusable socket path");
      },
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => long.dir,
    });
    const problem = controlSocketPathProblem(long.dir);
    if (problem === undefined) throw new Error("expected a socket path problem");
    const unavailable = { state: "unavailable", reason: problem.message } as const;
    expect(await owner.pairOffer("open")).toEqual(unavailable);
    expect(await owner.pairedDevices()).toEqual(unavailable);
    expect(await owner.mcp("state")).toEqual(unavailable);
    expect(starts).toBe(0);
  });
});

const JOIN_LINK = "doriface://pair#x&m=1";
const missing = (path: string) =>
  new LocalHostStartError({ code: "hc-binary-missing", message: "not found", details: "raw", path });
const joining = async (failure: LocalHostStartError) => {
  const calls: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ meshId: "m1", hostId: "h1", withdrewOffer: false }),
  });
  cleanups.push(() => server.stop(true));
  const stateDir = makeStateDir("dh5262-");
  const owner = createHostOwner(
    {
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
      startWithoutOffer: async () => {
        calls.push("start");
        if (!calls.includes("install")) throw failure;
        return { url: `ws://127.0.0.1:${server.port}/v1/hc`, token: "t0k" };
      },
    },
    async () => void calls.push("install"),
  );
  return { owner, calls };
};

describe("adding this computer to a mesh (#5262)", () => {
  test("a missing herdr-core is installed on the way, so one click is enough", async () => {
    const { owner, calls } = await joining(missing("hc"));
    expect(await owner.meshJoin(JOIN_LINK, undefined)).toEqual({ joined: { meshId: "m1", hostId: "h1" } });
    expect(calls).toEqual(["start", "install", "start"]);
  });

  test("a chosen hc that is gone is not replaced, and only a join installs", async () => {
    const chosen = await joining(missing("/chosen/hc"));
    expect(await chosen.owner.meshJoin(JOIN_LINK, undefined)).toMatchObject({ refused: "failed" });
    const listing = await joining(missing("hc"));
    expect(await listing.owner.pairedDevices()).toMatchObject({ state: "unavailable" });
    expect([...chosen.calls, ...listing.calls]).toEqual(["start", "start"]);
  });

  test("an already-member answer keeps its leave command through the owner, which an older host omits", async () => {
    const stateDir = makeStateDir("dh5262-already-");
    const leave = "doriface-host mesh leave --state-dir '/x'";
    let result: Record<string, unknown> = {
      meshId: "m1",
      hostId: "h1",
      withdrewOffer: false,
      already: true,
      leave,
    };
    await listenStubControl(stateDir, () => ({ ok: true, result }));
    const owner = createHostOwner({
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
      startWithoutOffer: async () => {
        throw new Error("should not start a second host");
      },
    });
    const answer = await owner.meshJoin(JOIN_LINK, undefined);
    expect(answer).toEqual({ joined: { meshId: "m1", hostId: "h1" }, already: true, leave });
    expect(isMeshJoinAnswer(answer)).toBe(true);
    result = { meshId: "m1", hostId: "h1", withdrewOffer: false, already: true };
    expect(await owner.meshJoin(JOIN_LINK, undefined)).toEqual({
      joined: { meshId: "m1", hostId: "h1" },
      already: true,
    });
  });

  test("a refused join keeps the host's leave command, and a leave that is not a string is not passed", async () => {
    const stateDir = makeStateDir("dh5262-leave-");
    const leave = "doriface-host mesh leave --state-dir '/x'";
    const reason = "this host is in mesh m1 already: run mesh leave first";
    let reply: Record<string, unknown> = { ok: false, error: reason, leave };
    await listenStubControl(stateDir, () => reply);
    const owner = createHostOwner({
      runningEndpoint: () => undefined,
      command: { file: "never-started", args: [] },
      stateDir: () => stateDir,
      startWithoutOffer: async () => {
        throw new Error("should not start a second host");
      },
    });
    const answer = await owner.meshJoin(JOIN_LINK, undefined);
    expect(answer).toEqual({ refused: "failed", reason, leave });
    expect(isMeshJoinAnswer(answer)).toBe(true);
    reply = { ok: false, error: reason };
    expect(await owner.meshJoin(JOIN_LINK, undefined)).toEqual({ refused: "failed", reason });
    reply = { ok: false, error: reason, leave: 7 };
    expect(await owner.meshJoin(JOIN_LINK, undefined)).toEqual({ refused: "failed", reason });
  });
});

const outside = (stateDir: string, start: () => Promise<never>) =>
  createHostOwner({
    startWithoutOffer: start,
    runningEndpoint: () => undefined,
    command: { file: "never-started", args: [] },
    stateDir: () => stateDir,
  });

describe("Disconnect a machine on a computer outside the mesh shown (#5259)", () => {
  test("a computer that never joined a mesh starts no host to be refused by", async () => {
    let starts = 0;
    const owner = outside(makeStateDir("dh5259-none-"), async () => {
      starts += 1;
      throw new Error("herdr-core was not found on PATH (hc)");
    });
    expect(await owner.meshRevoke("h-box", undefined)).toEqual({ refused: "not-member" });
    expect(starts).toBe(0);
  });

  test("a mesh member whose host does not start says so, the raw text apart", async () => {
    const stateDir = makeStateDir("dh5259-start-");
    writeFileSync(join(stateDir, "mesh.json"), "{}", { mode: 0o600 });
    const owner = outside(stateDir, async () => {
      throw new Error("herdr-core was not found on PATH (hc)");
    });
    expect(await owner.meshRevoke("h-box", undefined)).toEqual({
      refused: "failed",
      reason: "This computer's host did not start.",
      details: "herdr-core was not found on PATH (hc)",
    });
  });

  test("a member host that does not know the member says so, and only a host in no mesh is called outside it", async () => {
    const stateDir = makeStateDir("dh5259-other-");
    let error = `no member "h-box" in this host's view of the mesh (a member by mesh name or hostId)`;
    await listenStubControl(stateDir, () => ({ ok: false, error }));
    const owner = outside(stateDir, async () => {
      throw new Error("a host already runs");
    });
    const unknown = await owner.meshRevoke("h-box", undefined);
    expect(unknown).toEqual({ refused: "unknown-member" });
    expect(isMeshRevokeAnswer(unknown)).toBe(true);
    error = "this host is in no mesh";
    const noMesh = await owner.meshRevoke("h-box", undefined);
    expect(noMesh).toEqual({ refused: "not-member" });
    expect(isMeshRevokeAnswer(noMesh)).toBe(true);
    error = "the mesh changed since the preview";
    expect(await owner.meshRevoke("h-box", ["h-box"])).toEqual({ refused: "failed", reason: error });
  });
});
