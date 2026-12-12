import { join } from "node:path";
import { agentRow, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { showAges } from "./sidebar-measure.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
endOwnTerminals();
// Each case goes through Settings, types a printf and takes a DPR 2 full-page screenshot: no single step hangs, but on a
// loaded runner the whole case passes 60 s. A real hang still fails, at three times that.
test.slow();

/** `text` for printf: ASCII as is, every other byte (and printf's own \ % ') as octal, so little is typed. */
const printfText = (text: string): string =>
  [...new TextEncoder().encode(text)]
    .map((byte) => {
      if (byte === 0x0a) return "\\n";
      const plain = byte >= 0x20 && byte < 0x7f && byte !== 0x5c && byte !== 0x25 && byte !== 0x27;
      return plain ? String.fromCharCode(byte) : `\\${byte.toString(8)}`;
    })
    .join("");

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`configured Nerd Font at 16 points, ${colorScheme} ${width}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      // The phone list finds the row by its age, which a row younger than a minute does not draw (#2864).
      await showAges(page);
      // An idle agent, so the phone's Agents list lists it, unlike a New tab shell (#3408).
      const name = `font-${colorScheme}-${width}`;
      const address = startIdleShell("host", name);
      await page.goto("/");
      await agentRow(page, name, false).click({ timeout: 20_000 });
      await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("$", { timeout: 15_000 });
      await page.getByRole("link", { name: "Settings" }).first().click();
      await page
        .getByRole("tab", { name: "Terminal", exact: true })
        .or(page.getByRole("button", { name: "Terminal", exact: true }))
        .first()
        .click();
      await page.getByRole("textbox", { name: "font-size", exact: true }).fill("16");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Add font-family", exact: true }).click();
      await page.keyboard.type("'GeistMono Nerd Font Mono'");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Close settings" }).first().click();
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      // The phone's open terminal lives in the route (`/?t=<key>`, #975), and the desktop opened this one with no `?t=`, so at
      // 390 the phone opens on its agent list: the list is what a phone uses to reach a terminal — this test's one.
      if (width === 390) {
        // Only the phone shell renders this container (phone-shell.tsx, ScrollArea slot="agents-list" -> data-slot), so the
        // wide sidebar's identical AgentRows can never satisfy the count (#527: they did, before the phone had mounted).
        const agents = page.locator(
          "[data-slot='agents-list'] button:has(:is([data-floor='name'], [data-card-name])):has(time)",
        );
        // Wait for the compact tier's own switch: the phone tree commits once the window's width has settled
        // (apps/web/src/layout/window-resize.ts), after setViewportSize resolves (and after Close settings' history.back()
        // lands); until then the desktop sidebar, whose rows match the same list, is still the one drawn (#527, #3459 P1).
        await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible({ timeout: 30_000 });
        await expect(agents, "the phone lists the one terminal this test opened").toHaveCount(1, { timeout: 30_000 });
        await agents.click();
      }
      const terminal = page.locator(`[data-terminal="${address}"]:visible`);
      await expect(terminal).toContainText("$");
      const output =
        "Ghostty font-size = 16\nGeistMono Nerd Font Mono\n\n\uf015  home  \ue0b0  \uf07b  project\n0123456789 ABCDEFGHIJKLM\nabcdefghijklmnopqrstuvwxyz\n";
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type(`printf '\\033[2J\\033[H${printfText(output)}'; PS1='$ '`);
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("GeistMono Nerd Font Mono");
      // Ghostty's 16 points as CSS pixels on this platform: 1:1 on Apple platforms, 96/72 elsewhere.
      const apple = await page.evaluate(() => /Mac|iPhone|iPad|iPod/i.test(navigator.platform));
      const px = 16 * (apple ? 1 : 96 / 72);
      await expect.poll(() => terminal.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(px, 3);
      const filename = `terminal-font-${colorScheme}-${width}.png`;
      const dir = process.env["FONT_SCREENSHOT_DIR"];
      await page.screenshot({ path: dir === undefined ? testInfo.outputPath(filename) : join(dir, filename) });
    });
  }
}
