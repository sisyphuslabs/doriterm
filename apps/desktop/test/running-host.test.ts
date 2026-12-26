import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { controlSocketPathLimit, controlSocketPathProblem } from "../../host/src/control-socket-path.ts";
import { stateDirWithSocketLength } from "../../host/src/testing/socket-path.ts";
import { requestRunningHost } from "../src/main/running-host.ts";

const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

describe("asking a running host over its control socket", () => {
  test("a state folder whose socket path is too long names the limit and remedy instead of no host (#5390)", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const long = stateDirWithSocketLength(limit + 1);
    bases.push(long.base);
    const reply = await requestRunningHost(long.dir, { op: "pair-state" });
    const problem = controlSocketPathProblem(long.dir);
    if (problem === undefined) throw new Error("expected a socket path problem");
    expect(reply).toEqual({ kind: "unavailable", reason: problem.message });
  });

  test("at the limit a missing host still reads as no host, as it does today", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const at = stateDirWithSocketLength(limit);
    bases.push(at.base);
    await expect(requestRunningHost(at.dir, { op: "pair-state" })).resolves.toEqual({ kind: "no-host" });
  });
});
