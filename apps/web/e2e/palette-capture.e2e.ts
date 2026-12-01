// The command palette (design screen 6) at 1440, 768 and 390 in both themes, on today's core:
// CAPTURE=1 CAPTURE_DIR=<dir> bunx playwright test palette-capture
import { join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

const OUT = process.env["CAPTURE_DIR"] ?? join(import.meta.dirname, "../test-results/palette");
const SIZES = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");

for (const theme of ["night", "day"] as const) {
  test(`palette ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    // The app draws the theme the person chose, not the system's: pick it as Settings > Appearance stores it.
    await page.addInitScript((chosen) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
    }, theme);
    await page.setViewportSize(SIZES[0]);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await terminal.click();
    await page.keyboard.type(
      "mkdir -p src docs && echo x > src/deploy.ts && echo x > docs/deploy-notes.md && echo made\r",
    );
    await expect(terminal).toContainText("made", { timeout: 15_000 });
    await page.keyboard.type("clear\r");
    await expect(terminal).not.toContainText("made", { timeout: 15_000 });
    const shootFrom = async (index: number): Promise<void> => {
      const size = SIZES[index];
      if (size === undefined) return;
      await page.setViewportSize(size);
      const palette = page.getByRole("dialog", { name: "Command palette" });
      if (await palette.isVisible()) await page.keyboard.press("Escape");
      await expect(palette).toHaveCount(0);
      await page.keyboard.press("Control+Shift+P");
      await page.getByRole("combobox").fill("dep");
      await expect(palette.getByRole("group", { name: "Files" }).getByRole("option").first()).toBeVisible({
        timeout: 15_000,
      });
      await page.mouse.move(size.width - 4, size.height - 4);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() =>
        document
          .getAnimations()
          .every((motion) => motion.playState !== "running" || motion.effect?.getTiming().iterations === Infinity),
      );
      await page.screenshot({ path: join(OUT, `06-palette-${size.width}-${theme}.png`) });
      return shootFrom(index + 1);
    };
    await shootFrom(0);
  });
}
