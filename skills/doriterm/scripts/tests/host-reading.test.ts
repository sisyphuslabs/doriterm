import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { replyError } from "../src/rpc.ts";
import {
  type Control,
  hostApi,
  hostControl,
  locateStateDir,
  parseDevices,
  relayStateIn,
  systemdJournal,
} from "../src/host.ts";
import { fakePeer, type PeerSocket, replyLine } from "./support/fake-peer.ts";
import { scratchDir } from "./support/scratch.ts";

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

describe("reading the host", () => {
  test("the relay state is the last relay line the host logged", () => {
    const log = [
      "2026-11-19T06:06:03Z relay: connecting to https://relay.example",
      "2026-11-19T06:06:04Z relay: connected to https://relay.example",
      "2026-11-19T11:00:47Z relay: uplink closed (1006); reconnecting in 172 ms",
    ].join("\n");

    expect(relayStateIn(log)).toBe("reconnecting");
    expect(
      relayStateIn(`${log}\n2026-11-19T11:00:48Z relay: connected to https://relay.example`),
    ).toBe("connected");
    expect(relayStateIn("host started")).toBeUndefined();
  });

  test("a paired device gets the short id the host's own CLI prints", () => {
    const devices = parseDevices(
      JSON.stringify({
        version: 1,
        devices: [
          {
            clientStaticPub: Buffer.alloc(32, 7).toString("base64url"),
            name: "Chrome on macOS",
            pairedAt: "2026-11-06T11:09:03.604Z",
          },
        ],
      }),
    );

    expect(devices).toEqual([
      {
        id: "4BB06F8E",
        pairedAt: "2026-11-06T11:09:03.604Z",
        name: "Chrome on macOS",
      },
    ]);
  });

  test("the state dir that holds a mesh wins over one that only holds keys", () => {
    const home = "/home/me";
    const state = join(home, ".local", "state");
    const present = new Set([
      join(home, ".local", "bin", "doriface-host"),
      join(state, "doriface-host", "host-keys.json"),
      join(state, "doriface-host-mesh", "host-keys.json"),
      join(state, "doriface-host", "mesh.json"),
    ]);

    const located = locateStateDir({ home, env: {}, exists: (path: string) => present.has(path) });

    expect(located).toBe(join(state, "doriface-host"));
  });

  test("an empty XDG_STATE_HOME or DORIFACE_HOST_STATE_DIR counts as unset", () => {
    const env = { XDG_STATE_HOME: "", DORIFACE_HOST_STATE_DIR: "" };

    expect(locateStateDir({ home: "/home/me", env, exists: () => false })).toBe(
      "/home/me/.local/state/doriface-host",
    );
  });

  test("a devices file that cannot be read as devices is an error, not an empty list", () => {
    const corrupt = (json: string): string => {
      try {
        parseDevices(json);
        return "parsed";
      } catch (error) {
        return error instanceof DoritermError ? error.code : String(error);
      }
    };

    expect(corrupt("{not json")).toBe("host_state_corrupt");
    expect(corrupt('{"version":1}')).toBe("host_state_corrupt");
    expect(corrupt('{"devices":[{"name":"no key"}]}')).toBe("host_state_corrupt");
    expect(parseDevices('{"version":1,"devices":[]}')).toEqual([]);
  });
});

describe("the log of the Linux service that is installed", () => {
  // The setup skill's log says stopped, the unit's journal connected.
  const relayWith = async (
    unit: (log: string) => string,
    { state = [".local", "state"], config = [".config"], env = (_home: string) => ({}) } = {},
  ) => {
    const home = scratchDir();
    const log = join(home, ...state, "doriterm-setup", "doriface-host.log");
    const units = join(home, ...config, "systemd", "user");
    mkdirSync(dirname(log), { recursive: true });
    mkdirSync(units, { recursive: true });
    writeFileSync(log, "relay: uplink stopped (4403): revoked\n");
    writeFileSync(join(units, "doriface-host.service"), unit(log));
    const status = await hostApi(
      async () => null,
      { home, env: env(home), exists: existsSync },
      () => home,
      async () => "relay: connected to https://relay.example",
    ).status();
    return status.relay;
  };
  const setupUnit = (log: string): string =>
    `[Service]\nStandardOutput=append:${log}\nStandardError=append:${log}\n`;
  const installerUnit = (): string => "[Service]\nRestart=always\n";

  test("is the file the setup skill's unit names", async () => {
    expect(await relayWith(setupUnit)).toBe("stopped");
  });

  test("is found when the state and config folders are moved", async () => {
    const moved = {
      state: ["xdg-state"],
      config: ["xdg-config"],
      env: (home: string) => ({ XDG_CONFIG_HOME: join(home, "xdg-config") }),
    };

    expect(await relayWith(setupUnit, moved)).toBe("stopped");
  });

  test("is the installer unit's journal, not a log an earlier setup left behind", async () => {
    expect(await relayWith(installerUnit)).toBe("connected");
  });
});

describe("a service journal that cannot be read", () => {
  test.each([
    ["the machine has no journalctl", "cannot start journalctl"],
    ["the core runs all the execs it allows", "16 execs are running already"],
  ])("%s: costs the relay state, not what the host answered", async (_, message) => {
    const home = scratchDir();
    const journal = systemdJournal({
      exec: () => Promise.reject(replyError("machine.exec", { code: -32000, message, data: {} })),
    });

    const status = await hostApi(
      async () => null,
      { home, env: {}, exists: () => false },
      () => home,
      journal,
    ).status();

    expect([status.running, status.answered, status.relay]).toEqual([true, true, undefined]);
  });
});

describe("asking the host", () => {
  test("a host that answers but refuses mesh-status is running", async () => {
    const peer = fakePeer(
      (socket) => socket.write(replyLine({ ok: false, error: "not in a mesh" })),
      "host.sock",
    );
    const stateDir = (): string => dirname(peer.path);
    const where = { home: scratchDir(), env: {}, exists: () => false };

    const status = await hostApi(hostControl(stateDir), where, stateDir).status();

    expect([status.running, status.answered]).toEqual([true, true]);
    peer.stop();
  });

  test.each([
    { name: "never answers", answer: (): void => undefined },
    {
      name: "closes the connection instead of answering",
      answer: (socket: PeerSocket) => socket.end(),
    },
  ])(
    "a host that takes mesh-status and $name is running and has not answered",
    async ({ answer }) => {
      const peer = fakePeer(answer, "host.sock");
      const stateDir = (): string => dirname(peer.path);
      const where = { home: scratchDir(), env: {}, exists: () => false };
      const impatient: Control = (request) => hostControl(stateDir)(request, 50);
      const journal = async (): Promise<string> => "relay: connected to https://relay.example";

      const status = await hostApi(impatient, where, stateDir, journal).status();

      expect(status).toEqual({
        stateDir: stateDir(),
        running: true,
        answered: false,
        relay: "connected",
      });
      peer.stop();
    },
  );

  test("a host that is not there is not running", async () => {
    const dir = scratchDir();
    const where = { home: dir, env: {}, exists: () => false };

    const status = await hostApi(
      hostControl(() => dir),
      where,
      () => dir,
    ).status();

    expect([status.running, status.answered]).toEqual([false, false]);
  });

  test("with no log file, the relay state comes from the host's journal", async () => {
    const peer = fakePeer(
      (socket) => socket.write(replyLine({ ok: false, error: "not in a mesh" })),
      "host.sock",
    );
    const stateDir = (): string => dirname(peer.path);
    const where = { home: scratchDir(), env: {}, exists: () => false };
    const journal = async (): Promise<string> =>
      [
        "2026-11-29T09:54:16Z relay: uplink closed (1006); reconnecting in 136 ms",
        "2026-11-29T09:54:17Z relay: connected to https://relay.example",
      ].join("\n");

    const status = await hostApi(hostControl(stateDir), where, stateDir, journal).status();

    expect(status.relay).toBe("connected");
    peer.stop();
  });

  test("a log that cannot be read costs only the relay state", async () => {
    // A folder in the log's place fails to read for every user, root included.
    const home = scratchDir();
    mkdirSync(join(home, "Library", "Logs", "doriface-host.log"), { recursive: true });
    const where = { home, env: {}, exists: existsSync };

    const status = await hostApi(
      async () => ({}),
      where,
      () => home,
    ).status();

    expect(status).toMatchObject({ running: true, answered: true, relay: undefined });
  });

  test("the journal is the doriface-host user unit's, read through the core", async () => {
    const asked: unknown[] = [];
    const box = (exitCode: number) => ({
      exec: async (command: string | readonly string[]) => {
        asked.push(command);
        return {
          exitCode,
          signal: undefined,
          stdout: "relay: connected to x",
          stderr: "",
          timedOut: false,
          truncated: false,
          elapsedMs: 1,
        };
      },
    });

    expect(await systemdJournal(box(0))()).toBe("relay: connected to x");
    expect(await systemdJournal(box(127))()).toBeUndefined();
    expect(asked[0]).toEqual(
      expect.arrayContaining(["journalctl", "--user", "-u", "doriface-host"]),
    );
  });

  test("a corrupt devices.json in the state dir fails the read", async () => {
    const dir = scratchDir();
    writeFileSync(join(dir, "devices.json"), "{not json");
    const api = hostApi(
      hostControl(() => dir),
      { home: dir, env: {}, exists: () => false },
      () => dir,
    );

    expect(await kindOf(api.devices())).toBe("host_state_corrupt");
  });
});
