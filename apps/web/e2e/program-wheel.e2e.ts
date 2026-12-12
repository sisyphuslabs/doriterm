import type { Locator } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { closeSettings, openTerminalSettings } from "./terminal-settings.ts";

test.use({ serviceWorkers: "block" });

/** How many wheel-up reports (button 64) the program has echoed so far. */
async function upReports(terminal: Locator): Promise<number> {
  return (await terminal.evaluate((root) => root.textContent ?? "")).split("^[[<64;").length - 1;
}

test("a program that reads the mouse hears a quick spin as its lines and Scroll sensitivity scales it (#3607)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(
    "stty -icanon -echo min 1 time 0; printf '\\033[?1049h\\033[?1000h\\033[?1006hALT-%s\\n' READY; cat -v\r",
  );
  await expect(terminal).toContainText("ALT-READY");
  // Chromium's pixels per wheel line on this platform: macOS sends its accelerated lines × 40, others about 120 a notch.
  const pixelsPerLine = await page.evaluate(() => (navigator.platform.startsWith("Mac") ? 40 : 120));
  const grid = terminal.locator(".term-row:not(.term-scrollback-row)").first();
  await grid.hover({ position: { x: 12, y: 6 } });

  await page.mouse.wheel(0, -4);
  await expect.poll(() => upReports(terminal)).toBe(1);

  const spin = 12 * pixelsPerLine;
  await page.mouse.wheel(0, -spin);
  await expect.poll(() => upReports(terminal)).toBe(1 + 12);

  await openTerminalSettings(page);
  const control = page.getByRole("textbox", { name: "Scroll sensitivity", exact: true });
  await control.fill("3");
  await control.press("Enter");
  await expect(control).toHaveValue("3");
  await closeSettings(page);
  await grid.hover({ position: { x: 12, y: 6 } });

  await page.mouse.wheel(0, -4);
  await expect.poll(() => upReports(terminal)).toBe(1 + 12 + 3);
});
