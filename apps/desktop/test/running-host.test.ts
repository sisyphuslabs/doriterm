import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { controlSocketPathLimit, socketDir } from "../../host/src/control-socket-path.ts";
import { listenControl } from "../../host/src/control.ts";
import { stateDirWithSocketLength } from "../../host/src/testing/socket-path.ts";
import { requestRunningHost } from "../src/main/running-host.ts";

const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

describe("asking a running host over its control socket", () => {
  test("a host whose state folder has too long a path for a socket is found and answers (#3246)", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const long = stateDirWithSocketLength(limit + 1);
    bases.push(long.base);
    mkdirSync(long.dir, { recursive: true, mode: 0o700 });
    await expect(requestRunningHost(long.dir, { op: "pair-state" })).resolves.toEqual({ kind: "no-host" });
    const control = listenControl(long.dir, async () => ({ state: "none" }), { peer: () => ({ allowed: true }) });
    bases.push(socketDir(long.dir));
    try {
      expect(await requestRunningHost(long.dir, { op: "pair-state" })).toEqual({
        kind: "ok",
        result: { state: "none" },
      });
    } finally {
      control.stop();
    }
  });

  test("at the limit a missing host still reads as no host, as it does today", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const at = stateDirWithSocketLength(limit);
    bases.push(at.base);
    await expect(requestRunningHost(at.dir, { op: "pair-state" })).resolves.toEqual({ kind: "no-host" });
  });
});
