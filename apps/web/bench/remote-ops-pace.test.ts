import { expect, test } from "bun:test";
import { DialBudget } from "../src/connection/relay-dial-budget.ts";
import { budgetRoom } from "./remote-ops-pace.ts";

test("a spent budget is waited out before the timed dial, which then acquires without waiting", async () => {
  let now = 0;
  const dials = new DialBudget(3, () => now);
  await dials.acquire(3);
  const waits: number[] = [];
  await budgetRoom(dials, 3, async (ms) => {
    waits.push(ms);
    now += ms;
  });
  expect(waits).toEqual([60_000]);
  expect(dials.waitMs(3)).toBe(0);
});
