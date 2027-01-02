import { expect, test, type Locator } from "@playwright/test";

test.use({ reducedMotion: "reduce", viewport: { width: 412, height: 823 } });

function hasInk(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext("2d");
    if (!context) throw new Error("Fleet canvas has no 2D context");
    return context.getImageData(0, 0, element.width, element.height).data.some((value) => value !== 0);
  });
}

for (const trigger of ["scroll", "keyboard", "click"]) {
  test(`reduced motion draws a still fleet on first ${trigger}`, async ({ page }) => {
    await page.clock.install();
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const canvas = page.locator("[data-fleet] canvas");
    const join = page.locator('[data-fleet-step="2"]');
    await expect(canvas).not.toBeInViewport();
    expect(await hasInk(canvas)).toBe(false);

    // Keep the buttons offscreen until the first input has drawn the diagram.
    // Playwright's normal click scrolls and focuses first, masking a missing click listener.
    if (trigger === "scroll") {
      await canvas.scrollIntoViewIfNeeded();
      await expect.poll(() => hasInk(canvas)).toBe(true);
    } else if (trigger === "keyboard") {
      await join.evaluate((button: HTMLElement) => button.focus({ preventScroll: true }));
      await expect(join).toBeFocused();
      expect(await hasInk(canvas)).toBe(true);
      await page.keyboard.press("Enter");
    } else {
      await join.evaluate((button: HTMLElement) => button.click());
      expect(await hasInk(canvas)).toBe(true);
    }

    await canvas.scrollIntoViewIfNeeded();
    await expect(canvas).toBeInViewport();
    const scene = trigger === "scroll" ? 0 : 2;
    const selected = page.locator(`[data-fleet-step="${scene}"]`);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(`[data-fleet-text="${scene}"]`)).toBeVisible();

    // Cross the normal 5.6 s scene change and check the pixels as well as the selected button.
    const frame = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
    const still = await frame();
    await page.clock.fastForward(6000);
    expect((await frame()) === still, "Reduced motion must keep the diagram still").toBe(true);
    await expect(selected).toHaveAttribute("aria-pressed", "true");

    await page.locator('[data-fleet-step="1"]').click();
    await expect(page.locator('[data-fleet-text="1"]')).toBeVisible();
    expect((await frame()) === still, "Selecting Work must redraw the diagram").toBe(false);
  });
}

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  // An animated switch into the revoke scene looks up the work scene by name (WORK_SCENE); a renamed scene throws here.
  test("an animated switch into the revoke scene raises no page error", async ({ page }) => {
    await page.goto("/");
    const canvas = page.locator("[data-fleet] canvas");
    await canvas.scrollIntoViewIfNeeded();
    await expect(canvas).toBeInViewport();

    const error = page.waitForEvent("pageerror", { timeout: 1000 }).catch(() => null);
    const revoke = page.locator('[data-fleet-step="3"]');
    await revoke.click();
    expect(await error, "Revoke scene must animate in without a page error").toBeNull();
    await expect(revoke).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-fleet-text="3"]')).toBeVisible();
  });
});
