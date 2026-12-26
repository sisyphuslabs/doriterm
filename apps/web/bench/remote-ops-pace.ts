import type { DialBudget } from "../src/connection/relay-dial-budget.ts";

/** Waits until `cost` upgrades fit in the budget without spending them, so the dial timed next starts at once. */
export async function budgetRoom(
  dials: Pick<DialBudget, "waitMs">,
  cost: number,
  sleep: (ms: number) => Promise<void> = Bun.sleep,
): Promise<void> {
  for (let wait = dials.waitMs(cost); wait > 0; wait = dials.waitMs(cost)) {
    // oxlint-disable-next-line no-await-in-loop -- the budget is asked again once the wait is over
    await sleep(wait);
  }
}
