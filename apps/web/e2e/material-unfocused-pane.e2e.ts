import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";

endOwnTerminals();

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

/**
 * The part of the desktop app's material sheet that reaches a pane, as apps/desktop/src/config/window-material.ts writes
 * it (materialCss) at 72% window opacity on macOS and Windows 11: the content column clears, the panes' region is tinted
 * with --term-bg, and a terminal's pane frame clears so the tint shows through it. A browser has no material, so the sheet
 * is injected here.
 */
const MATERIAL_SHEET = [
  "[data-window-content] { background-color: transparent; }",
  "[data-window-content] > main { background-color: color-mix(in srgb, var(--term-bg) 72%, transparent); }",
  "[data-window-content] > main :is([data-pane-kind=terminal], [data-terminal-pane], [data-slot=terminal-viewport]) { background-color: transparent; }",
].join(" ");

/**
 * An unfocused split pane's header still paints the card under the material, rather than falling through to the dark
 * terminal tint behind the pane (#4628). Its rounded corners lie outside the pane, over the tinted gap, so they are left
 * out.
 */
test("an unfocused split pane's header keeps its card under the window material (#4628)", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("doriface.appearance", JSON.stringify({ mode: "light", terminal: "dark" })),
  );
  await page.goto("/");
  await openNewTerminal(page);
  await page.getByRole("button", { name: "Split right" }).click();
  const header = page.locator('[data-split="true"][data-focused="false"] > header');
  await expect(header).toHaveCount(1);
  // The pane starts at the single-pane width; measure it once the split has laid it out.
  await expect.poll(async () => (await header.boundingBox())?.width ?? Infinity).toBeLessThan(1440 / 2);
  const box = (await header.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const inset = 16;
  const top = Math.ceil(box.y);
  const clip = { x: box.x + inset, y: top, width: box.width - 2 * inset, height: Math.floor(box.y + box.height) - top };
  expect(clip.height).toBeGreaterThan(0);
  const plain = await page.screenshot({ clip, animations: "disabled", caret: "hide" });

  await page.addStyleTag({ content: MATERIAL_SHEET });

  await expect(page.locator("[data-window-content] > main")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const material = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
  expect(material.equals(plain), "the unfocused header's pixels changed under the material sheet").toBe(true);
});
