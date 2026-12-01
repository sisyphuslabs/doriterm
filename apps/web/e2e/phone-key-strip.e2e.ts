import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { CARD_ROW, key, keysBar, openPhoneTerminal, PHONE, seedKeyBar } from "./phone-key-bar.ts";

// The input card's toggle is a key a person places (#3292): these specs open the card, so their bar carries it.
test.beforeEach(async ({ page }) => seedKeyBar(page, CARD_ROW));

test.use({ serviceWorkers: "block", ...PHONE });

const strip = (page: Page) => keysBar(page).locator('[data-slot="terminal-keys-scroll"]');
const pinned = (page: Page) => keysBar(page).getByRole("group", { name: "Actions", exact: true });
const padKey = (page: Page) => keysBar(page).getByRole("button", { name: "Arrow keys", exact: true });
const pad = (page: Page) => page.getByRole("group", { name: "Arrow keys", exact: true });
const field = (page: Page) => page.getByLabel("Type into the terminal");

async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("not laid out");
  return box;
}

/** Scrolls the strip so the pad's key sits in its middle, and waits for the scroll to land. */
async function centrePadKey(page: Page): Promise<void> {
  const target = await strip(page).evaluate((el) => {
    const button = el.querySelector('[aria-label="Arrow keys"]');
    if (!(button instanceof HTMLElement)) throw new Error("no pad key in the strip");
    const left = Math.max(0, button.offsetLeft + button.offsetWidth / 2 - el.clientWidth / 2);
    el.scrollTo({ left });
    return Math.min(left, el.scrollWidth - el.clientWidth);
  });
  await expect.poll(() => strip(page).evaluate((el) => Math.round(el.scrollLeft))).toBe(Math.round(target));
  await atRest(page);
}

for (const width of [390, 430]) {
  test(`at ${width} the pinned group keeps its place while the strip scrolls to its end`, async ({ page }) => {
    await openPhoneTerminal(page, width);
    const buttons = pinned(page).getByRole("button");
    // The mic and the keyboard's button, as the photo draws the bar's end (#3292).
    await expect(buttons).toHaveCount(2);
    const before = await Promise.all([boxOf(buttons.nth(0)), boxOf(buttons.nth(1))]);
    await strip(page).evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
    await expect
      .poll(() => strip(page).evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1))
      .toBe(true);
    await atRest(page);
    const after = await Promise.all([boxOf(buttons.nth(0)), boxOf(buttons.nth(1))]);
    expect(after).toEqual(before);
    // The strip ends before the pinned pair: no scrolled key passes under it.
    const [scroller, first] = await Promise.all([boxOf(strip(page)), boxOf(buttons.nth(0))]);
    expect(scroller.x + scroller.width).toBeLessThanOrEqual(first.x);
  });

  test(`at ${width} the pad opens over its key where the strip scrolled it, and closes as the strip scrolls`, async ({
    page,
  }) => {
    await openPhoneTerminal(page, width);
    await centrePadKey(page);
    await padKey(page).click();
    await expect(pad(page)).toBeVisible();
    await atRest(page);
    const [keyBox, padBox, tailBox] = await Promise.all([
      boxOf(padKey(page)),
      boxOf(pad(page)),
      boxOf(pad(page).locator('[data-slot="pad-tail"]')),
    ]);
    expect(padBox.y + padBox.height).toBeLessThanOrEqual(keyBox.y);
    expect(Math.abs(tailBox.x + tailBox.width / 2 - (keyBox.x + keyBox.width / 2))).toBeLessThanOrEqual(3);

    await strip(page).evaluate((el) => el.scrollBy({ left: 40 }));
    await expect(pad(page)).toBeHidden();
    await expect(padKey(page)).toHaveAttribute("aria-pressed", "false");
  });

  test(`at ${width} the input card is one slim line that grows with its text up to a cap`, async ({ page }) => {
    await openPhoneTerminal(page, width);
    await key(page, "Type in a field").click();
    await expect(field(page)).toBeFocused();
    await atRest(page);
    const card = page.getByRole("group", { name: "Input card", exact: true });
    const collapsed = (await boxOf(card)).height;
    expect(collapsed).toBeLessThanOrEqual(48 + 8);
    expect((await boxOf(field(page))).height).toBeLessThanOrEqual(48);

    await page.keyboard.type("one\ntwo\nthree");
    await expect.poll(async () => (await boxOf(field(page))).height).toBeGreaterThan(collapsed + 30);
    const grown = (await boxOf(field(page))).height;

    await page.keyboard.type("\nfour\nfive\nsix\nseven\neight");
    // Past five lines the field stops growing and scrolls inside.
    await expect.poll(() => field(page).evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const capped = (await boxOf(field(page))).height;
    expect(capped).toBeGreaterThan(grown);
    await page.keyboard.press("Enter");
    await page.keyboard.type("nine");
    await expect.poll(async () => (await boxOf(field(page))).height).toBe(capped);
  });
}
