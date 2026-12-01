import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { atRest } from "./at-rest.ts";
import { expectTouchTargets, FULL_ROW, key, keysBar, openPhoneTerminal, PHONE, seedKeyBar } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

// The keys these tests press are not all on a fresh phone's bar (mockup P8, #3185): seed the row they test.
test.beforeEach(async ({ page }) => seedKeyBar(page, FULL_ROW));

const scroller = (page: Page) => page.locator('[data-slot="terminal-keys-scroll"]');
const box = async (item: Locator) => await item.boundingBox();

const SCROLLED = [
  "Control",
  "Shift",
  "Tab",
  "Escape",
  "Arrow keys",
  "Shift Tab",
  "Return",
  "Switch session",
  "Paste",
] as const;
const fixedSlots = (page: Page) => [
  page.getByLabel("Type into the terminal"),
  page.getByRole("button", { name: /^Dictate into / }),
  key(page, "Hide keyboard"),
];

for (const width of [320, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`at ${width} in ${colorScheme} the row scrolls while the input and keyboard stay fixed`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      await openPhoneTerminal(page, width);
      await key(page, "Type in a field").click();
      await atRest(page);
      await page.screenshot({ path: testInfo.outputPath("phone-keys.png") });
      await expect(page.getByLabel("Type into the terminal")).toBeVisible();
      await Promise.all(
        SCROLLED.map((name) => expect(scroller(page).getByRole("button", { name, exact: true })).toHaveCount(1)),
      );
      await expect(scroller(page).getByRole("textbox")).toHaveCount(0);
      await expect(scroller(page).getByRole("button", { name: "Hide keyboard", exact: true })).toHaveCount(0);
      // The card's toggle is a key of the row now (#3292), so it scrolls with the strip.
      await expect(scroller(page).getByRole("button", { name: "Type in a field", exact: true })).toHaveCount(1);
      await expectTouchTargets(keysBar(page));

      const row = scroller(page);
      const dimensions = await row.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
      expect(dimensions.scroll).toBeGreaterThan(dimensions.client);

      // The pinned pair stays fixed at the right and the input card stays fixed above the row while keys scroll.
      await atRest(page);
      const before = await Promise.all(fixedSlots(page).map(box));
      await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBe(dimensions.scroll - dimensions.client);
      const after = await Promise.all(fixedSlots(page).map(box));
      expect(after).toEqual(before);
      for (const slot of after) {
        expect(slot?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((slot?.x ?? 0) + (slot?.width ?? Infinity)).toBeLessThanOrEqual(width);
      }
      const [field, card, keyboard] = after;
      const rowBox = await box(row);
      expect((field?.y ?? 0) + (field?.height ?? 0)).toBeLessThanOrEqual((keyboard?.y ?? 0) + 1);
      expect((rowBox?.x ?? 0) + (rowBox?.width ?? 0)).toBeLessThanOrEqual(card?.x ?? 0);
      expect((card?.x ?? 0) + (card?.width ?? 0)).toBeLessThanOrEqual((keyboard?.x ?? 0) + 1);
      expect(keyboard?.x ?? 0).toBeGreaterThan(width - 60);
      await page.screenshot({ path: testInfo.outputPath("phone-keys-scrolled.png") });
    });
  }
}

test("scrolled-in keys and the fixed slots both reach the terminal", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await page.keyboard.type("cat -v\r");
  // The four arrows live in the pad now, which its key in the strip opens.
  await key(page, "Arrow keys").click();
  await key(page, "Left arrow").click();
  await key(page, "Up arrow").click();
  await key(page, "Down arrow").click();
  await key(page, "Right arrow").click();
  await key(page, "Arrow keys").click();
  await page.keyboard.type("q\r");
  await expect(terminal).toContainText(/\^\[\[D\^\[\[A\^\[\[B\^\[\[Cq/, { timeout: 15_000 });

  await key(page, "Type in a field").click();

  await atRest(page);
  await expect(page.getByLabel("Type into the terminal")).toBeFocused();
  await key(page, "Hide keyboard").click();
  await expect(key(page, "Show keyboard")).toBeVisible();
  await expect(key(page, "Hide keyboard")).toHaveCount(0);
});

test("ctrl and shift stay latched for the arrow that follows them", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await page.keyboard.type("cat -v\r");
  const ctrl = key(page, "Control");
  const shift = key(page, "Shift");
  await ctrl.click();
  await shift.click();
  await expect(ctrl).toHaveAttribute("aria-pressed", "true");
  await expect(shift).toHaveAttribute("aria-pressed", "true");
  // The arrows live in the pad: its Right arrow is the key the latched modifiers apply to.
  await key(page, "Arrow keys").click();
  await key(page, "Right arrow").click();
  await expect(ctrl).toHaveAttribute("aria-pressed", "false");
  await expect(shift).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.type("q\r");
  await expect(terminal).toContainText(/\^\[\[1;6Cq/, { timeout: 15_000 });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`at desktop width in ${colorScheme} the terminal keeps its full workspace`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      await page.goto("/");
      const terminal = await openNewTerminal(page);
      await page.keyboard.type("echo desktop-$((6*7))\r");
      await expect(terminal).toContainText("desktop-42");
      await expect(page.getByLabel("Type into the terminal")).toHaveCount(0);
      await expect(keysBar(page)).toHaveCount(0);
      await expect(page.getByRole("contentinfo")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
      await page.screenshot({ path: testInfo.outputPath("desktop-terminal.png") });
    });
  }
});
