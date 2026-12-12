// The phone's long lists (#3459 A3): the Agents list and four Settings sections, each flung once (40 frames) while the
// harness records, the gesture size #3459's restyle counts imply. These are the scenarios Wave 1's ScrollArea and kept-scroll work moved most (agents-fling 1889 ms,
// settings-Keybindings-scroll 2772 ms at the baseline).
import { atRest } from "../e2e/at-rest.ts";
import { endOwnTerminals } from "../e2e/own-terminals.ts";
import { fling, markScroller } from "./gestures.ts";
import { measure } from "./measure.ts";
import { expect, test } from "./phone-test.ts";
import { agentCard, FLING_AGENTS, seedPhone } from "./seed.ts";

endOwnTerminals();

test("agents-fling", async ({ page }) => {
  seedPhone({ count: FLING_AGENTS });
  await page.goto("/");
  const list = page.getByRole("main");
  await expect(agentCard(page, 0)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.locator("[data-agent-card]").count(), { timeout: 30_000 }).toBeGreaterThan(30);
  await atRest(page);
  await markScroller(list, "y");
  await measure(page, "agents-fling", () => fling(page, { flings: 1 }));
});

for (const section of ["Keybindings", "Terminal", "Appearance", "Machines"]) {
  test(`settings-${section}-scroll`, async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("link", { name: "Settings" }).first().click();
    const sheet = page.locator("[data-settings-sheet]");
    await sheet.getByRole("button", { name: section, exact: true }).first().click();
    await atRest(page);
    await markScroller(sheet, "y");
    await measure(page, `settings-${section}-scroll`, () => fling(page, { px: 1600, flings: 1 }));
  });
}
