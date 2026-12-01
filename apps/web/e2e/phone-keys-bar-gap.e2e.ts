import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard, key, keysBar, openPhoneTerminal, scrollDocument, showKeyboard } from "./phone-key-bar.ts";

// An iPhone 15 Pro (393 x 852 pt) with its keyboard up, with and without the 44 pt bar iOS draws over it (#3139).
test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

const WIDTH = 393;
const HEIGHT = 852;
const KEYBOARD = 336;
const SHAPE = { raiseOnFocus: true, innerHeightFollows: true, pan: 0 } as const;

/** The empty page between the terminal's bottom edge and the keys bar's top edge, and the bar's bottom edge. */
async function edges(page: Page): Promise<{ readonly strip: number; readonly barBottom: number }> {
  return page.evaluate(() => {
    const terminal = document.querySelector("[data-terminal]")?.getBoundingClientRect();
    const bar = document.querySelector('[role="toolbar"][aria-label="Terminal keys"]')?.getBoundingClientRect();
    if (terminal === undefined || bar === undefined) throw new Error("terminal or keys bar not laid out");
    return { strip: Math.round(bar.top - terminal.bottom), barBottom: Math.round(bar.bottom) };
  });
}

// A real iPhone keeps its 34 pt home inset while the keyboard is up; Playwright reports 0, so the token is set by hand.
const HOME_INDICATOR = 34;

for (const accessory of [0, 44]) {
  for (const scroll of [0, 39]) {
    for (const home of [0, HOME_INDICATOR]) {
      test(`393: keyboard ${KEYBOARD} + ${accessory}, page scrolled ${scroll}, home inset ${home}: the terminal ends at the keys`, async ({
        page,
      }) => {
        await openPhoneTerminal(page, WIDTH, SHAPE);
        if (home > 0) await page.addStyleTag({ content: `:root { --safe-bottom: ${home}px !important; }` });
        await page.setViewportSize({ width: WIDTH, height: HEIGHT });
        await showKeyboard(page, KEYBOARD + accessory);
        if (scroll > 0) await scrollDocument(page, scroll);
        await expect(keysBar(page)).toBeVisible();
        // The bar rests on the keyboard and the terminal reaches down to it, with no strip of page between them.
        await expect.poll(async () => (await edges(page)).strip).toBe(0);
        // In page coordinates: the installed app's scroll lifts the page, so the keyboard's top sits that much lower in it.
        const keyboardTop = HEIGHT - KEYBOARD - accessory + scroll;
        expect(Math.abs((await edges(page)).barBottom - keyboardTop)).toBeLessThanOrEqual(1);
      });
    }
  }
}

// The owner's repro (#3139): the keys docked over a 34 pt home inset, then the keyboard raised. The docked bar carries the
// inset as its own padding; riding, it drops it. The terminal must end at the riding bar at once, not only after the
// input card opens and closes.
for (const accessory of [0, 44]) {
  test(`393: keys docked over the home inset, keyboard ${KEYBOARD} + ${accessory}: no band before the input card`, async ({
    page,
  }) => {
    await fakeSoftKeyboard(page, { raiseOnFocus: false, innerHeightFollows: true, pan: 0 });
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await page.goto("/");
    await page.addStyleTag({ content: `:root { --safe-bottom: ${HOME_INDICATOR}px !important; }` });
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
    await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
    await expect(keysBar(page)).toBeVisible();
    await key(page, "Show keyboard").click();
    await showKeyboard(page, KEYBOARD + accessory);
    await expect(key(page, "Hide keyboard")).toBeVisible();
    await expect.poll(async () => (await edges(page)).strip).toBe(0);
  });
}
