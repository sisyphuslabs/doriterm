// #2616: the arrow pad drags by its grabber and pins with its padlock; its place and the lock are this device's, so a
// reload, or another terminal, opens it where it was left. A drag sends no key and keeps the keyboard up.
import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import {
  expectTouchTargets,
  key,
  openPhoneTerminal,
  PHONE,
  resizeSeen,
  panViewport,
  showKeyboard,
} from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const pad = (page: Page): Locator => page.getByRole("group", { name: "Arrow keys", exact: true });
const grabber = (page: Page): Locator => key(page, "Move arrow keys");
const padlock = (page: Page): Locator => key(page, "Lock arrow keys in place");

async function openPad(page: Page): Promise<void> {
  const toggle = key(page, "Arrow keys");
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await expect(pad(page)).toBeVisible();
  await atRest(page);
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
}

/** Drags the grabber by (dx, dy) with one pointer, in steps, as a finger does. */
async function drag(page: Page, dx: number, dy: number): Promise<void> {
  const from = await box(grabber(page));
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

test("the arrow pad drags by its grabber, stays on screen, pins with its padlock, and keeps its place after a reload", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openPad(page);
  const textarea = page.locator("[data-terminal] textarea");
  await expectTouchTargets(pad(page));
  const before = await box(pad(page));
  const screen = await terminal.innerText();

  // A drag moves the pad by the drag's distance, its tail no longer points at the key, and no key reaches the program.
  await drag(page, -30, -180);
  await expect.poll(async () => (await box(pad(page))).y).toBeCloseTo(before.y - 180, 0);
  expect((await box(pad(page))).x).toBeCloseTo(before.x - 30, 0);
  await expect(pad(page).locator('[data-slot="pad-tail"]')).toHaveCount(0);
  await expect(textarea).toBeFocused();
  await atRest(page);
  expect(await terminal.innerText()).toBe(screen);

  // Past the screen's edge the pad stops at it: the pad and its grabber stay whole on screen.
  await drag(page, -1000, -2000);
  const handle = await box(page.locator('[data-slot="pad-handle"]'));
  const edged = await box(pad(page));
  expect(Math.round(edged.x)).toBe(0);
  expect(Math.round(handle.y)).toBe(0);

  // A drag beyond the soft keyboard stops at its top, not behind it.
  await drag(page, 120, 300);
  const visibleBottom = await page.evaluate(() => window.visualViewport?.height ?? window.innerHeight);
  await expect.poll(async () => (await box(pad(page))).y).toBe(Math.min(edged.y + 300, visibleBottom - edged.height));

  // Pinned, the grabber moves nothing.
  const pinnedAt = await box(pad(page));
  await padlock(page).click();
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
  await expect(textarea).toBeFocused();
  await drag(page, 80, 80);
  await atRest(page);
  expect(await box(pad(page))).toEqual(pinnedAt);

  // A reload opens the pad where it was left, still pinned: the place is this device's, kept with its keys bar.
  await page.reload();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 20_000 });
  await key(page, "Show keyboard").click();
  await expect(key(page, "Hide keyboard")).toBeVisible();
  await atRest(page);
  await openPad(page);
  expect(await box(pad(page))).toEqual(pinnedAt);
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
});

async function expectLockInReach(page: Page): Promise<void> {
  await atRest(page);
  await expect(padlock(page)).toBeInViewport({ ratio: 1 });
  const locked = await box(padlock(page));
  expect(locked.width).toBeGreaterThanOrEqual(44);
  expect(locked.height).toBeGreaterThanOrEqual(44);
  const viewport = await page.evaluate(() => ({
    top: window.visualViewport?.offsetTop ?? 0,
    left: window.visualViewport?.offsetLeft ?? 0,
    width: window.visualViewport?.width ?? window.innerWidth,
    height: window.visualViewport?.height ?? window.innerHeight,
  }));
  expect(locked.x).toBeGreaterThanOrEqual(viewport.left);
  expect(locked.y).toBeGreaterThanOrEqual(viewport.top);
  expect(locked.x + locked.width).toBeLessThanOrEqual(viewport.left + viewport.width);
  expect(locked.y + locked.height).toBeLessThanOrEqual(viewport.top + viewport.height);
  await padlock(page).click({ trial: true });
}

test("a pad pinned at the edge can be unlocked and dragged after rotating, resizing and reloading", async ({
  page,
}) => {
  await openPhoneTerminal(page, 390, "resize");
  await openPad(page);
  await drag(page, -1000, -2000);
  await padlock(page).click();
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
  await expectLockInReach(page);
  await resizeSeen(page, { width: 844, height: 390 });
  await expectLockInReach(page);
  await resizeSeen(page, { width: 568, height: 320 });
  await expectLockInReach(page);
  await page.reload();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 20_000 });
  await key(page, "Show keyboard").click();
  await atRest(page);
  await openPad(page);
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
  await expectLockInReach(page);
  await padlock(page).tap();
  await expect(grabber(page)).toHaveAttribute("aria-disabled", "false");
  const before = await box(pad(page));
  await drag(page, 30, 40);
  await expect.poll(async () => (await box(pad(page))).y).toBeCloseTo(before.y + 40, 0);
  await expectLockInReach(page);
});

test("panning and shrinking the visual viewport keeps the lock reachable without overwriting the saved place", async ({
  page,
}) => {
  await openPhoneTerminal(page);
  await openPad(page);
  await drag(page, -1000, -2000);
  await padlock(page).click();
  const before = await box(pad(page));
  await panViewport(page, 80);
  await expectLockInReach(page);
  await showKeyboard(page, 460);
  await expectLockInReach(page);
  await showKeyboard(page, 336);
  await panViewport(page, 0);
  await atRest(page);
  await expect.poll(() => box(pad(page))).toEqual(before);
});
