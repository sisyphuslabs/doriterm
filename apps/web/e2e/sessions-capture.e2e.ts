// Sessions (design screen 7) after a core restart, at 1440 and 768 in both themes, plus what a 390 phone shows:
// CAPTURE=1 CAPTURE_DIR=<dir> bunx playwright test sessions-capture
import { devices } from "@playwright/test";
import { join } from "node:path";
import { startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn, machineRow, OFFLINE_TEST_TIMEOUT_MS, reconnect, REDIAL_BOUND_MS, switchTo } from "./machine-switch.ts";

const { defaultBrowserType: _browser, ...PHONE } = devices["iPhone 14"];
const OUT = process.env["CAPTURE_DIR"] ?? join(import.meta.dirname, "../test-results/sessions");
const SIZES = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ serviceWorkers: "block" });

for (const theme of ["night", "day"] as const) {
  test(`sessions ${theme}`, async ({ page }) => {
    test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    // The app draws the theme the person chose, not the system's: pick it as Settings > Appearance stores it.
    await page.addInitScript((chosen) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
    }, theme);
    await page.setViewportSize(SIZES[0]);
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: 30_000 });
    startShell("machine", `api-${theme}`);
    hcOn("machine", ["run", "--bg", "--name", `dev-${theme}`, "--label", "space=api", "--", "bun", "run", "dev"]);
    // Neither is an agent, so the Agents list shows neither (#3408): the machine's core says the command runs.
    await expect.poll(() => hcOn("machine", ["ls", "--json"]), { timeout: 15_000 }).toContain(`dev-${theme}`);
    switchTo("off");
    reconnect();
    await expect(machineRow(page)).toContainText("connected", { timeout: REDIAL_BOUND_MS });
    await page.getByRole("button", { name: "Command palette" }).click();
    await page.getByRole("combobox").fill("Open Sessions");
    await page.keyboard.press("Enter");
    const list = page.locator("section[aria-labelledby='sessions-title']");
    await expect(list).toContainText("bun run dev", { timeout: 15_000 });
    await page.mouse.move(SIZES[0].width - 4, SIZES[0].height - 4);
    const shootFrom = async (index: number): Promise<void> => {
      const size = SIZES[index];
      if (size === undefined) return;
      await page.setViewportSize(size);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() =>
        document
          .getAnimations()
          .every((motion) => motion.playState !== "running" || motion.effect?.getTiming().iterations === Infinity),
      );
      await page.screenshot({ path: join(OUT, `07-sessions-${size.width}-${theme}.png`) });
      return shootFrom(index + 1);
    };
    await shootFrom(0);
    await page.setViewportSize(SIZES[0]);
    const restore = list.getByRole("button", { name: "Restore", exact: true }).first();
    await restore.hover();
    await page.screenshot({ path: join(OUT, `07-sessions-1440-${theme}-restore-hover.png`) });
    await restore.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await page.mouse.move(4, SIZES[0].height - 4);
    await page.screenshot({ path: join(OUT, `07-sessions-1440-${theme}-restore-focus.png`) });
    const all = list.getByRole("button", { name: /^Restore all/ });
    await all.hover();
    await page.screenshot({ path: join(OUT, `07-sessions-1440-${theme}-restore-all-hover.png`) });
    await all.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await page.mouse.move(4, SIZES[0].height - 4);
    await page.screenshot({ path: join(OUT, `07-sessions-1440-${theme}-restore-all-focus.png`) });
  });
}

for (const theme of ["night", "day"] as const) {
  test.describe(`phone ${theme}`, () => {
    test.use(PHONE);
    test(`a phone reaches Sessions from the restart badge, ${theme}`, async ({ page }) => {
      test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
      await page.addInitScript((chosen) => {
        localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
      }, theme);
      await page.goto("/");
      await expect(
        machineRow(page)
          .or(page.getByRole("heading", { name: "Agents" }))
          .first(),
      ).toBeVisible({
        timeout: 30_000,
      });
      startShell("machine", `pa-${theme}`);
      hcOn("machine", ["run", "--bg", "--name", `pd-${theme}`, "--label", "space=api", "--", "bun", "run", "dev"]);
      await expect.poll(() => hcOn("machine", ["ls", "--json"]), { timeout: 15_000 }).toContain(`pd-${theme}`);
      switchTo("off");
      reconnect();
      const badge = page.getByRole("button", { name: /to restore$/ });
      await expect(badge).toBeVisible({ timeout: REDIAL_BOUND_MS });
      await page.screenshot({ path: join(OUT, `07-sessions-390-${theme}-badge.png`) });
      await badge.click();
      await expect(page.getByRole("heading", { name: "Sessions", level: 1 }).first()).toBeVisible();
      const restore = page.getByRole("button", { name: "Restore", exact: true }).first();
      const box = await restore.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(OUT, `07-sessions-390-${theme}-phone.png`) });
    });
  });
}
