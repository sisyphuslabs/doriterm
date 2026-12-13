import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";

for (const phone of [true, false]) {
  test.describe(phone ? "phone" : "desktop", () => {
    test.use({ ...(phone ? PHONE : { viewport: { width: 1280, height: 800 } }), serviceWorkers: "block" });

    test("the palette enters and leaves from the same control and reopening discards the old exit", async ({
      page,
    }) => {
      await page.goto("/");
      const button = page.getByRole("button", { name: phone ? "Command palette" : /Commands/ }).first();
      await expect(page.locator("html[data-ready]")).toHaveCount(1);
      await atRest(page);
      const center = await button.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      });
      await button.click();
      const panel = page.getByRole("dialog", { name: "Command palette" });
      await expect(panel).toBeVisible();
      await atRest(page);
      const result = await panel.evaluate(async (node) => {
        const pivot = getComputedStyle(node).transformOrigin;
        const origin = pivot.split(" ").map(parseFloat);
        const box = node.getBoundingClientRect();
        const ghost = new Promise<HTMLElement>((resolve) => {
          const observer = new MutationObserver(() => {
            const exit = document.querySelector<HTMLElement>("body > [data-leaving]:has(input)");
            if (!exit) return;
            observer.disconnect();
            resolve(exit);
          });
          observer.observe(document.body, { childList: true });
        });
        node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        const exit = await ghost;
        for (const animation of exit.getAnimations()) animation.pause();
        return {
          x: box.x + Number(origin[0]),
          y: box.y + Number(origin[1]),
          same: getComputedStyle(exit).transformOrigin === pivot,
        };
      });
      expect(result.x).toBeCloseTo(Number(center[0]), 0);
      expect(result.y).toBeCloseTo(Number(center[1]), 0);
      expect(result.same).toBe(true);
      await button.click();
      await expect(panel).toBeVisible();
      await expect(page.locator("body > [data-leaving]")).toHaveCount(0);
      await expect(panel.getByRole("combobox")).toBeFocused();
    });

    test("reduced motion keeps the palette in place and leaves no moving copy", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/");
      await page
        .getByRole("button", { name: phone ? "Command palette" : /Commands/ })
        .first()
        .click();
      const panel = page.getByRole("dialog", { name: "Command palette" });
      await expect(panel).toBeVisible();
      expect(await panel.evaluate((node) => getComputedStyle(node).transform)).toBe("none");
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      expect(await page.locator("body > [data-leaving]").count()).toBe(0);
    });
  });
}

test.describe("interrupt a route push", () => {
  test.use({ ...PHONE, serviceWorkers: "block" });

  test("Back reverses at the visible Settings edge", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Spaces", exact: true }).click();
    await atRest(page);
    await page.getByRole("link", { name: /^Settings/ }).click();
    const sheet = page.locator("[data-settings-sheet]");
    const before = await sheet.evaluate((node) => {
      const slide = node
        .getAnimations()
        .find((anim) => anim instanceof CSSTransition && anim.transitionProperty === "transform");
      if (!slide) throw new Error("expected an arriving sheet");
      slide.pause();
      slide.currentTime = Number(slide.effect?.getTiming().duration) / 5;
      new MutationObserver((_, observer) => {
        const ghost = document.querySelector("body > [data-leaving].motion-push");
        if (!ghost) return;
        for (const motion of ghost.getAnimations()) {
          motion.pause();
          motion.currentTime = 0;
        }
        observer.disconnect();
      }).observe(document.body, { childList: true });
      return node.getBoundingClientRect().left;
    });
    expect(before).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    const exit = page.locator("body > [data-leaving].motion-push");
    expect(await exit.evaluate((node) => node.getBoundingClientRect().left)).toBeCloseTo(before, 0);
    await expect(page.getByRole("heading", { name: "Spaces", level: 1 })).toBeVisible();
  });
});
