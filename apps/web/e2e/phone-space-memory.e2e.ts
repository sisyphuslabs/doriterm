// A space reopens on the view it was left on (Terminals, Files or Changes are peers on its segment), while Back and the
// edge swipe both pop the navigation stack and leave the space (Q's ruling on the mobile UX audit, 2026-12-13).
import { endStarted, seedWebsite, startMockupAgents } from "./capture-phone-mockup-shots.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";
import { atRest } from "./at-rest.ts";
import { swipe } from "./touch-swipe.ts";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.beforeEach(() => {
  clearLayouts();
  seedWebsite(startMockupAgents());
});
test.afterEach(endStarted);

test("the space reopens on Files after Back and after an edge swipe, and both leave for Spaces", async ({ page }) => {
  await page.goto("/?v=spaces");
  const row = page
    .getByRole("main")
    .getByRole("button", { name: /^website\b/ })
    .first();
  const views = page.getByRole("group", { name: "website views" });
  const spaces = page.getByRole("heading", { level: 1, name: "Spaces", exact: true });
  await row.tap({ timeout: 20_000 });
  await views.getByRole("button", { name: "Files", exact: true }).tap();
  await expect(views.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Back to Spaces" }).tap();
  await expect(spaces).toBeVisible();
  await row.tap();
  await expect(views.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-pressed", "true");
  // The edge swipe starts once the space has arrived, as a finger would.
  await atRest(page);
  await swipe(page, 4, 300, 450);
  await expect(spaces).toBeVisible({ timeout: 10_000 });
  await row.tap();
  await expect(views.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-pressed", "true");
  await views.getByRole("button", { name: /^Terminals/ }).tap();
  await page.getByRole("button", { name: "Back to Spaces" }).tap();
  await row.tap();
  await expect(views.getByRole("button", { name: /^Terminals/ })).toHaveAttribute("aria-pressed", "true");
});
