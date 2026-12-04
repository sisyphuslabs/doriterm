import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import {
  hostApi,
  hostControl,
  locateStateDir,
  parseDevices,
  relayStateIn,
  systemdJournal,
} from "../src/host.ts";
import { fakePeer, replyLine } from "./support/fake-peer.ts";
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

describe("asking the host", () => {
  test("a host that answers but refuses mesh-status is running", async () => {
    const peer = fakePeer(
      (socket) => socket.write(replyLine({ ok: false, error: "not in a mesh" })),
      "host.sock",
    );
    const stateDir = (): string => dirname(peer.path);
    const where = { home: scratchDir(), env: {}, exists: () => false };

    const status = await hostApi(hostControl(stateDir), where, stateDir).status();

    expect(status.running).toBe(true);
    peer.stop();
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
