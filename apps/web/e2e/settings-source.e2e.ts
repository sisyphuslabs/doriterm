import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";

test.describe("Settings from Spaces", () => {
  test.use({ ...PHONE, serviceWorkers: "block" });

  test("the push covers the same Spaces panel that owned the gear", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Spaces", exact: true }).click();
    const spaces = page.locator('[data-slot="tab-panel"][data-tab="spaces"]');
    await expect(spaces).toBeVisible();
    await expect(page.locator("html[data-ready]")).toHaveCount(1);
    await atRest(page);
    const result = await spaces.evaluate(async (panel) => {
      const gear = panel.querySelector<HTMLAnchorElement>('a[href="/settings"]');
      if (!gear) throw new Error("Spaces has no Settings gear");
      const arrived = new Promise<Element>((resolve) => {
        const observer = new MutationObserver(() => {
          const sheet = document.querySelector("[data-settings-sheet]");
          if (!sheet) return;
          observer.disconnect();
          resolve(sheet);
        });
        observer.observe(document.body, { childList: true, subtree: true });
      });
      gear.click();
      const sheet = await arrived;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const slide = sheet
        .getAnimations()
        .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "transform");
      if (!slide) throw new Error("Settings did not slide in");
      slide.pause();
      slide.currentTime = Number(slide.effect?.getTiming().duration) / 5;
      const edge = sheet.getBoundingClientRect().left;
      return {
        moving: edge > 0 && edge < innerWidth,
        visible: panel.isConnected && getComputedStyle(panel).visibility === "visible",
        selected: document.querySelector('[aria-label="Sections"] [aria-current="page"]')?.textContent,
      };
    });
    expect(result).toEqual({ moving: true, visible: true, selected: "Spaces" });
  });
});

test("the desktop Settings dialog scales around the control that opened it", async ({ page }) => {
  await page.goto("/");
  const gear = page.getByRole("link", { name: /^Settings/ }).first();
  const source = await gear.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await gear.click();
  const dialog = page.locator("[data-settings-dialog]");
  await expect(dialog).toBeVisible();
  await atRest(page);
  const pivot = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const [x, y] = getComputedStyle(element).transformOrigin.split(" ").map(parseFloat);
    return { x: box.x + Number(x), y: box.y + Number(y) };
  });
  expect(pivot.x).toBeCloseTo(source.x, 0);
  expect(pivot.y).toBeCloseTo(source.y, 0);
});
