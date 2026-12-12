import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, opened, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { swipe } from "./touch-swipe.ts";

// A bottom sheet drags down by its title row (#3032): far or fast enough it is dismissed, otherwise it settles back.

test.use({ serviceWorkers: "block", ...PHONE });

endOwnTerminals();

async function openSessionSheet(page: Page): Promise<{ readonly top: number; readonly height: number }> {
  await openPhoneTerminal(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: /^Session actions for / })
    .click();
  await opened(page.getByRole("dialog"));
  const box = await page.getByRole("dialog").boundingBox();
  if (box === null) throw new Error("the session sheet has no box");
  return { top: box.y, height: box.height };
}

test("a bottom sheet shows the grabber that says it drags", async ({ page }) => {
  await openSessionSheet(page);
  const grabber = page.getByRole("dialog").locator("[aria-hidden].rounded-full").first();
  await expect(grabber).toBeVisible();
});

test("dragged down past a third of its height, the sheet is dismissed", async ({ page }) => {
  const { top, height } = await openSessionSheet(page);
  await swipe(page, 120, 120, 500, 12, top + 24, top + 24 + height * 0.6);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a short slow drag settles the sheet back where it rests", async ({ page }) => {
  const { top } = await openSessionSheet(page);
  await swipe(page, 120, 120, 900, 12, top + 24, top + 64);
  await atRest(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  const settled = await page.getByRole("dialog").boundingBox();
  expect(Math.abs((settled?.y ?? 0) - top)).toBeLessThan(1);
});

test("a short flick down dismisses it", async ({ page }) => {
  const { top } = await openSessionSheet(page);
  await swipe(page, 120, 120, 50, 5, top + 24, top + 84);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
