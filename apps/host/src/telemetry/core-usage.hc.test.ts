import { afterAll, expect, test } from "bun:test";
import { HcConnection } from "@doriface/client";
import { endSweeper } from "../end-sweeper.ts";
import { spawnHcLink } from "../mesh/hc-machines.ts";
import { createHcSession, stopLeftoverCores } from "../testing/hc-session.ts";
import { coreUsage } from "./core-usage.ts";
import type { UsageCount } from "./usage-counts.ts";

const session = createHcSession("core-usage");
const core = { hc: session.hc, session: session.name, env: session.env };

afterAll(async () => {
  await session.dispose();
  await stopLeftoverCores();
});

/** The counts recorded so far; `until` resolves once `n` of them are, before or after the call. */
function counts() {
  const seen: UsageCount[] = [];
  let wake: (() => void) | undefined;
  let want = 0;
  return {
    seen,
    usage: {
      count: (name: UsageCount): void => {
        seen.push(name);
        if (seen.length >= want) wake?.();
      },
      agentTerminals: () => {},
      deviceConnected: () => {},
    },
    until: (n: number): Promise<void> => {
      if (seen.length >= n) return Promise.resolve();
      want = n;
      const done = Promise.withResolvers<void>();
      wake = done.resolve;
      return done.promise;
    },
  };
}

test("the end sweeper's watch counts each terminal this machine starts, from the core's own events", async () => {
  const counted = counts();
  const sweeper = endSweeper(core, () => {}, spawnHcLink, coreUsage(counted.usage));
  const connection = await HcConnection.open(spawnHcLink(core));
  try {
    await sweeper.ensure();
    const argv = ["sh", "-c", "exec sleep 600"];
    const parent = (await connection.call("terminal.run", { argv })).address;
    await connection.call("terminal.run", { argv, parent });
    await counted.until(2);
    // A terminal one of this machine's terminals started is no run on behalf of another member.
    expect(counted.seen).toEqual(["terminals_started", "terminals_started"]);
  } finally {
    await sweeper.stop();
    connection.close();
  }
});
