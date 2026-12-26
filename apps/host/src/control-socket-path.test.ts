import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, rmSync, statSync } from "node:fs";
import {
  controlSocketPath,
  controlSocketPathLimit,
  openSocketDir,
  shortSocketBase,
  socketDir,
} from "./control-socket-path.ts";

const stateDirAt = (socketLength: number): string => `/${"a".repeat(socketLength - "/host.sock".length - 1)}`;
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("where a host keeps its sockets (#3246)", () => {
  for (const [platform, limit] of [
    ["darwin", 104],
    ["linux", 107],
  ] as const) {
    test(`${platform} accepts a socket path of ${limit} bytes: up to it they stay in the state folder, past it they do not`, () => {
      expect(controlSocketPathLimit(platform)).toBe(limit);
      expect(socketDir(stateDirAt(limit), platform)).toBe(stateDirAt(limit));
      const short = socketDir(stateDirAt(limit + 1), platform);
      expect(short.startsWith(`${shortSocketBase()}/`)).toBe(true);
      expect(`${short}/host.sock`.length).toBeLessThanOrEqual(limit);
      // The same place for everyone who asks, and one of its own for each state folder.
      expect(socketDir(stateDirAt(limit + 1), platform)).toBe(short);
      expect(socketDir(stateDirAt(limit + 2), platform)).not.toBe(short);
    });
  }

  test("Windows uses a named pipe, so the sockets' place never depends on the path's length there", () => {
    expect(controlSocketPathLimit("win32")).toBeUndefined();
    expect(socketDir(stateDirAt(300), "win32")).toBe(stateDirAt(300));
  });

  test.skipIf(process.platform === "win32")(
    "the short folder is this user's alone, and one open to others is not used",
    () => {
      const stateDir = `/${"b".repeat(200)}-${process.pid}`;
      const dir = openSocketDir(stateDir);
      made.push(dir);
      expect([shortSocketBase(), dir].map((each) => statSync(each).mode & 0o777)).toEqual([0o700, 0o700]);
      chmodSync(dir, 0o755);
      expect(() => controlSocketPath(stateDir)).toThrow("must be a folder of this user, closed to others (mode 0700)");
      expect(() => openSocketDir(stateDir)).toThrow("must be a folder of this user");
    },
  );
});
