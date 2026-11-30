import { devices, type Locator, type Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// A tap is not a hover (#3107): on a touch screen a tapped row or button goes back to its resting look once the finger is
// up, and a list row's press fill covers the row to the card's edges. A mouse still hovers as before. The touch half runs
// on WebKit (web-e2e-engines.yml), the engine iOS uses; the mouse half on every engine.

const RESTING = "rgba(0, 0, 0, 0)";

/** The row's own fill and its press layer's opacity, as drawn now. */
const drawn = (row: Locator) =>
  row.evaluate((element) => ({
    fill: getComputedStyle(element).backgroundColor,
    press:
      getComputedStyle(element, "::before").content === "none" ? "0" : getComputedStyle(element, "::before").opacity,
  }));

/** Taps a list row open, taps Back, and reads the row as the list shows it again. */
async function tapAndReturn(page: Page, name: string): Promise<void> {
  const row = page.locator("[data-settings-list]").getByRole("button", { name, exact: true });
  await row.tap();
  const back = page.getByRole("button", { name: "Settings", exact: true });
  await expect(back).toBeVisible();
  await back.tap();
  await expect(row).toBeVisible();
  await expect.poll(() => drawn(row)).toEqual({ fill: RESTING, press: "0" });
}

test.describe("on an iPhone", () => {
  const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 15 Pro"];
  test.use({ ...iphone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

  test("a tapped Settings row and button rest once the finger is up", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "touch emulation with iOS hover rules is WebKit's");
    await page.goto("/settings");
    const list = page.locator("[data-settings-list]");
    for (const name of ["Voice input", "Keyboard", "Appearance"]) {
      // oxlint-disable-next-line no-await-in-loop -- one tap lifts before the next row is tapped
      await tapAndReturn(page, name);
    }
    // The section's Back button, a ghost button with a hover fill, rests too after its tap brought the list back.
    await list.getByRole("button", { name: "Keyboard", exact: true }).tap();
    const back = page.getByRole("button", { name: "Settings", exact: true });
    await back.tap();
    await list.getByRole("button", { name: "Keyboard", exact: true }).tap();
    await expect(back).toBeVisible();
    await expect.poll(() => back.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(RESTING);
  });

  test("a row's press fill reaches the card's edges and takes its corners", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "touch emulation with iOS hover rules is WebKit's");
    await page.goto("/settings");
    const card = page.locator("[data-settings-list] [data-settings-card]").first();
    const rows = card.locator("[data-list-row]");
    const shape = await card.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const first = element.querySelector("[data-list-row]");
      if (first === null) return null;
      const layer = getComputedStyle(first, "::before");
      return {
        reach: Math.round(first.getBoundingClientRect().left + Number.parseFloat(layer.left)) - Math.round(box.left),
        corner: layer.borderTopLeftRadius,
        card: getComputedStyle(element).borderTopLeftRadius,
      };
    });
    expect(await rows.count()).toBeGreaterThan(0);
    expect(shape).not.toBeNull();
    expect(shape?.reach).toBe(0);
    expect(shape?.corner).toBe(shape?.card);
  });
});

test.describe("with a mouse", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, serviceWorkers: "block" });

  test("a Settings button still shows its hover fill", async ({ page }) => {
    await page.goto("/settings");
    const item = page
      .getByRole("navigation", { name: "Settings" })
      .getByRole("button", { name: "Keyboard", exact: true });
    await expect(item).toBeVisible();
    const atRest = await item.evaluate((element) => getComputedStyle(element).backgroundColor);
    await item.hover();
    await expect.poll(() => item.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(atRest);
  });
});
