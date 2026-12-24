import { expect, test } from "bun:test";
import { machinesApi } from "../src/machines.ts";
import { realSchedule } from "../src/schedule.ts";
import { localCore } from "./support/local-core.ts";
import { LONGEST, THIRTY_DAYS_MS, timerDelays } from "./support/timer-delays.ts";

test("a wait longer than a timer can hold is cut to the longest one, never fired at once", async () => {
  const delays = await timerDelays(async () => realSchedule(THIRTY_DAYS_MS, () => undefined)());

  expect(delays).toEqual([LONGEST]);
});

test("a fanout limit longer than a timer can hold does not end the calls at once", async () => {
  const machines = machinesApi(localCore().rpc);

  const delays = await timerDelays(() =>
    machines.fanout(["box"], async ({ name }) => name, { timeoutSeconds: THIRTY_DAYS_MS / 1000 }),
  );

  expect(Math.max(...delays)).toBe(LONGEST);
});
