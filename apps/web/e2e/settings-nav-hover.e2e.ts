// Settings navigation rows hold exact hit bounds, keep their box on press, and never dim or drop clicks on hover->click (#3474).
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });

const settingsNav = (page: Page) => page.getByRole("navigation", { name: "Settings" });

for (const scheme of ["light", "dark"] as const) {
  test.describe(`Settings nav hover-to-click stability in ${scheme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((mode) => {
        localStorage.setItem(
          "doriface.appearance",
          JSON.stringify({ mode, dark: "night", light: "day", density: "comfortable", custom: [] }),
        );
      }, scheme);
    });

    test("adjacent nav rows do not overlap hit targets, keep steady geometry on press, and stay selected while hovered", async ({
      page,
    }) => {
      await page.goto("/settings");
      const nav = settingsNav(page);
      const appearance = nav.getByRole("button", { name: "Appearance", exact: true });
      const terminal = nav.getByRole("button", { name: "Terminal", exact: true });
      await expect(appearance).toBeVisible();
      await expect(terminal).toBeVisible();

      // Start with Appearance selected and pointer away from the nav.
      await appearance.click();
      await page.mouse.move(10, 10);
      await expect(appearance).toHaveAttribute("aria-current", "page");

      const rects = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('nav[aria-label="Settings"] button')];
        const appEl = buttons.find((b) => b.textContent?.trim() === "Appearance");
        const termEl = buttons.find((b) => b.textContent?.trim() === "Terminal");
        if (appEl === undefined || termEl === undefined) throw new Error("missing Settings nav rows");
        const app = appEl.getBoundingClientRect();
        const term = termEl.getBoundingClientRect();
        return {
          app: {
            top: app.top,
            bottom: app.bottom,
            left: app.left,
            right: app.right,
            width: app.width,
            height: app.height,
          },
          term: {
            top: term.top,
            bottom: term.bottom,
            left: term.left,
            right: term.right,
            width: term.width,
            height: term.height,
          },
          selectedBg: getComputedStyle(appEl).backgroundColor,
          idleBg: getComputedStyle(termEl).backgroundColor,
        };
      });

      expect(rects.selectedBg).not.toBe(rects.idleBg);

      // 1. Every vertical pixel inside Appearance's visual box hits Appearance (no ::after overlap from Terminal),
      //    and every pixel inside Terminal's visual box hits Terminal.
      const centerX = Math.round(rects.app.left + rects.app.width / 2);
      const mismatchedHits = await page.evaluate(
        ({ x, app, term }) => {
          const bad: string[] = [];
          for (let y = Math.ceil(app.top + 1); y <= Math.floor(app.bottom - 1); y += 1) {
            const hit = document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() ?? null;
            if (hit !== "Appearance") bad.push(`y=${y} inside Appearance hit ${String(hit)}`);
          }
          for (let y = Math.ceil(term.top + 1); y <= Math.floor(term.bottom - 1); y += 1) {
            const hit = document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() ?? null;
            if (hit !== "Terminal") bad.push(`y=${y} inside Terminal hit ${String(hit)}`);
          }
          return bad;
        },
        { x: centerX, app: rects.app, term: rects.term },
      );
      expect(mismatchedHits).toEqual([]);

      // 2. Hovering the already-selected row (Appearance) must keep --selected and never dim to --hover.
      const appCenterY = Math.round(rects.app.top + rects.app.height / 2);
      await page.mouse.move(centerX, appCenterY);
      await page.waitForTimeout(160);
      const hoveredSelectedBg = await appearance.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(hoveredSelectedBg).toBe(rects.selectedBg);

      // 3. Hovering -> pressing -> releasing Terminal must not shrink/jolt the row, must reach --selected immediately
      //    while still hovered, and must not change again when the pointer leaves.
      const termCenterY = Math.round(rects.term.top + rects.term.height / 2);
      await page.mouse.move(centerX, termCenterY);
      await page.waitForTimeout(160);
      const hoverBg = await terminal.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(hoverBg).not.toBe(rects.idleBg);
      expect(hoverBg).not.toBe(rects.selectedBg);

      await page.mouse.down();
      await page.waitForTimeout(120);
      const duringPress = await terminal.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          width: box.width,
          height: box.height,
          top: box.top,
          left: box.left,
          hover: el.matches(":hover"),
          active: el.matches(":active"),
          bg: getComputedStyle(el).backgroundColor,
        };
      });
      expect(Math.abs(duringPress.width - rects.term.width)).toBeLessThan(0.5);
      expect(Math.abs(duringPress.height - rects.term.height)).toBeLessThan(0.5);
      expect(Math.abs(duringPress.top - rects.term.top)).toBeLessThan(0.5);
      expect(Math.abs(duringPress.left - rects.term.left)).toBeLessThan(0.5);
      expect(duringPress.hover).toBe(true);
      expect(duringPress.active).toBe(true);
      expect(duringPress.bg).toBe(rects.selectedBg);

      await page.mouse.up();
      await page.waitForTimeout(160);
      await expect(terminal).toHaveAttribute("aria-current", "page");
      const afterReleaseWhileHovered = await terminal.evaluate((el) => ({
        bg: getComputedStyle(el).backgroundColor,
        hover: el.matches(":hover"),
        width: el.getBoundingClientRect().width,
      }));
      expect(afterReleaseWhileHovered.hover).toBe(true);
      expect(afterReleaseWhileHovered.bg).toBe(rects.selectedBg);
      expect(Math.abs(afterReleaseWhileHovered.width - rects.term.width)).toBeLessThan(0.5);

      await page.mouse.move(10, 10);
      await page.waitForTimeout(160);
      const afterLeaveBg = await terminal.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(afterLeaveBg).toBe(rects.selectedBg);

      // 4. Hover-to-click near edges (bottom edge of Appearance, top/left/right edges of Terminal) never drops hover or clicks.
      const edgePoints = [
        { name: "Appearance bottom edge", target: appearance, x: centerX, y: Math.floor(rects.app.bottom) - 2 },
        { name: "Terminal top edge", target: terminal, x: centerX, y: Math.ceil(rects.term.top) + 2 },
        { name: "Appearance left edge", target: appearance, x: Math.ceil(rects.app.left) + 2, y: appCenterY },
        { name: "Terminal right edge", target: terminal, x: Math.floor(rects.term.right) - 2, y: termCenterY },
      ] as const;

      for (const pt of edgePoints) {
        // oxlint-disable-next-line no-await-in-loop -- sequential pointer interaction per edge
        await page.mouse.move(pt.x, pt.y);
        // oxlint-disable-next-line no-await-in-loop
        await expect
          .poll(() => pt.target.evaluate((el) => el.matches(":hover")), { message: `${pt.name} hover` })
          .toBe(true);
        // oxlint-disable-next-line no-await-in-loop
        await page.mouse.down();
        // oxlint-disable-next-line no-await-in-loop
        await page.waitForTimeout(80);
        // oxlint-disable-next-line no-await-in-loop
        const held = await pt.target.evaluate((el) => ({
          hover: el.matches(":hover"),
          active: el.matches(":active"),
        }));
        expect(held, `${pt.name} held`).toEqual({ hover: true, active: true });
        // oxlint-disable-next-line no-await-in-loop
        await page.mouse.up();
        // oxlint-disable-next-line no-await-in-loop
        await expect(pt.target, `${pt.name} selected after click`).toHaveAttribute("aria-current", "page");
      }
    });
  });
}
