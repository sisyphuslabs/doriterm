import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { key, keyboardFromTap, keysBar, openPhoneTerminal } from "./phone-key-bar.ts";

// The installed iOS app: the page itself shrinks for the soft keyboard (the inset stays 0), and the phone has a 34 pt
// home indicator. Playwright reports every safe-area inset as 0, so the test sets the token the app reads from it.
test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true });

const HOME_INDICATOR = 34;
const KEYBOARD = 336;

async function homeIndicator(page: Page): Promise<void> {
  await page.addStyleTag({ content: `:root { --safe-bottom: ${HOME_INDICATOR}px !important; }` });
}

const barBottom = async (page: Page): Promise<number> => {
  const box = await keysBar(page).boundingBox();
  if (box === null) throw new Error("the keys bar is not laid out");
  return box.y + box.height;
};

for (const width of [390, 430]) {
  test(`${width}: the keys sit on the keyboard with no home inset under them, and keep it with the keyboard down`, async ({
    page,
  }) => {
    await openPhoneTerminal(page, width, "resize");
    await homeIndicator(page);
    const height = 844 - KEYBOARD;
    await keyboardFromTap(page, key(page, "Show keyboard"), { width, height });
    await expect(key(page, "Hide keyboard")).toBeVisible();
    // The keyboard covers the home indicator: the bar's bottom edge is the keyboard's top edge.
    await expect.poll(() => barBottom(page)).toBeGreaterThanOrEqual(height - 1);
    // The terminal ends where the bar begins, with no strip of empty page between them.
    const terminal = await page.locator("[data-terminal]").boundingBox();
    const bar = await keysBar(page).boundingBox();
    if (terminal === null || bar === null) throw new Error("terminal or bar not laid out");
    expect(bar.y - (terminal.y + terminal.height)).toBeLessThanOrEqual(4);

    await key(page, "Hide keyboard").click();
    await page.setViewportSize({ width, height: 844 });
    await expect(key(page, "Show keyboard")).toBeVisible();
    // Docked with the keyboard down, the bar keeps the home indicator clear.
    await expect.poll(() => barBottom(page)).toBeLessThanOrEqual(844 - HOME_INDICATOR + 1);
  });
}
