import type { Page } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { rows } from "./sidebar-measure.ts";

// A desktop window whose primary pointer is a finger: the shell stays the wide one, while the sidebar draws what a touch
// screen can reach without a hover (#950, #992).
test.use({
  serviceWorkers: "block",
  viewport: { width: 1280, height: 720 },
  hasTouch: true,
  isMobile: false,
  deviceScaleFactor: 1,
});

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });

test("on a touch pointer the desktop sidebar's compact row draws no More; its actions open from its context menu", async ({
  page,
}) => {
  const address = startAgent("host", "touchrow", "idle");
  try {
    await page.goto("/");
    // The coarse layout follows the pointer, not the window: the desktop shell stays, with the photo's compact rows (#3319).
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const row = rows(sidebar(page).getByRole("region", { name: "Idle", exact: true }))
      .filter({ hasText: "touchrow" })
      .first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "More for touchrow" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pin touchrow to the top" })).toBeHidden();
    // A long press (a context menu) brings the row's actions.
    await row.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: /^Rename/ })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    endAgent("host", address);
  }
});
