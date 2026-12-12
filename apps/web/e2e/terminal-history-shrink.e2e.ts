import type { Locator } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/** What the scroll area holds below the last row: the grid's bottom padding, never another screenful. */
const roomBelowLastRow = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element) => {
    const rows = element.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)");
    const last = rows[rows.length - 1];
    return last === undefined ? Infinity : element.scrollHeight - (last.offsetTop + last.offsetHeight);
  });

/**
 * An agent's TUI clears the history and draws its transcript again, shorter (omo compacting its context), under a
 * terminal the person clicked into at the end of a long history. The terminal's hidden input field was placed at the
 * cursor on that click; left there, it held the scroll area 9000 px taller than the redrawn rows, so the reader could
 * scroll past the last row into blank space and a view left there stopped following output.
 */
test("history shrinking under the input field leaves no scroll room past the last row, and output is followed", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  hcOn("host", ["send", address, "seq -f 'hist-%04g' 1 600"]);
  await expect(terminal.locator(".term-row", { hasText: /^hist-0600/ }).last()).toBeAttached({ timeout: 30_000 });
  // A click places the field at the cursor, at the end of the long history.
  await terminal.click();
  const fieldTop = await terminal.locator("textarea").evaluate((field) => parseFloat(field.style.top));
  expect(fieldTop, "the field sits at the end of the 600 lines").toBeGreaterThan(5000);

  hcOn("host", [
    "send",
    address,
    String.raw`printf '\033[?2026h\033[3J\033[H\033[2J'; seq -f 'redrawn-%03g' 1 50; printf '\033[?2026l'`,
  ]);
  const lastRedrawn = terminal.locator(".term-row", { hasText: /^redrawn-050/ });
  await expect(lastRedrawn).toBeInViewport({ timeout: 30_000 });
  await expect.poll(() => roomBelowLastRow(terminal)).toBeLessThan(20);
  await expect(page.locator("[data-jump-to-bottom]")).toHaveCount(0);

  // The reader goes to the very end of the scroll area, as End or a drag to the scrollbar's end does.
  await terminal.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(lastRedrawn).toBeInViewport();

  hcOn("host", ["send", address, "seq -f 'after-%03g' 1 80"]);
  await expect(terminal.locator(".term-row", { hasText: /^after-080/ })).toBeInViewport({ timeout: 30_000 });
});

/**
 * The same field, placed at the end of a long history while the font was larger, and the font then made smaller: the
 * field's place, measured at the old row height, stood below the last of the smaller rows.
 */
test("a smaller font under the input field leaves no scroll room past the last row", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  const fontStyle = (css: string) =>
    page.evaluate((text) => {
      const style = document.getElementById("e2e-font") ?? document.head.appendChild(document.createElement("style"));
      style.id = "e2e-font";
      style.textContent = text;
    }, css);
  await fontStyle(".wterm.wterm { --term-font-pixels: 17px !important; }");
  hcOn("host", ["send", address, "seq -f 'hist-%04g' 1 600"]);
  await expect(terminal.locator(".term-row", { hasText: /^hist-0600/ }).last()).toBeAttached({ timeout: 30_000 });
  await terminal.click();
  const fieldTop = await terminal.locator("textarea").evaluate((field) => parseFloat(field.style.top));
  expect(fieldTop, "the field sits at the end of the 600 lines").toBeGreaterThan(5000);

  await fontStyle("");
  await expect.poll(() => roomBelowLastRow(terminal)).toBeLessThan(20);
  await expect(page.locator("[data-jump-to-bottom]")).toHaveCount(0);
});
