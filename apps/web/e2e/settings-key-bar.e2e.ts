// Settings > Key bar as Q's approved mockup P8 draws it (#3185): the bar as the terminal draws it, "In the bar · N" in
// the bar's order with a grip on every row, Edit for the only place keys are removed, and "Add keys" pills.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard, keysBar, openPhoneTerminal, PHONE, storedKeyBar } from "./phone-key-bar.ts";
import { openSettingsSection } from "./settings-sections.ts";

const hero = (page: Page) => page.locator("[data-key-bar-hero]");
const inTheBar = (page: Page) => page.getByRole("region", { name: /^In the bar/ });
const addKeys = (page: Page) => page.getByRole("region", { name: "Add keys" });

/** The bar's keys in the order it draws them, as the names a screen reader hears. */
async function barNames(scope: Locator): Promise<readonly string[]> {
  return scope
    .locator("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? ""));
}

/**
 * The drawn rows change as soon as the store applies a change, but the IndexedDB write commits after; a reload before
 * the commit loads the old document. Waits for the stored keys this host draws (a hidden `cmd` keeps its slot).
 */
const stored = async (page: Page, drawn: readonly string[]): Promise<readonly string[]> =>
  (await storedKeyBar(page)).filter((id) => drawn.includes(id));

const order = (page: Page): Promise<readonly string[]> =>
  page.locator("[data-edit-key]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-edit-key") ?? ""));

async function openKeyBar(page: Page): Promise<void> {
  await fakeSoftKeyboard(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" }).first()).toBeVisible({ timeout: 20_000 });
  await openSettingsSection(page, "Key bar");
  await expect(hero(page)).toBeVisible();
}

/** The mockup's bar with Shift Tab after Tab, as a fresh device has it: esc ctrl tab ⇧tab ^C ^D, the arrow pad, Paste, | and ~. */
const MOCKUP_ROW = ["esc", "ctrl", "tab", "shifttab", "interrupt", "ctrl-d", "arrows", "paste", "pipe", "tilde"];
const MOCKUP_NAMES = [
  "Escape",
  "Control",
  "Tab",
  "Shift Tab",
  "Control C",
  "Control D",
  "Arrow keys",
  "Paste",
  "Vertical bar",
  "Tilde",
];

const WIDTHS = [
  { width: 390, use: PHONE },
  { width: 820, use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
] as const;

for (const { width, use } of WIDTHS) {
  test.describe(`${width}`, () => {
    test.use({ serviceWorkers: "block", ...use });

    test("the page is the mockup's: the bar, In the bar · 10 in its order, and Add keys", async ({ page }) => {
      await openKeyBar(page);
      expect((await barNames(hero(page))).slice(0, MOCKUP_NAMES.length)).toEqual(MOCKUP_NAMES);
      await expect(inTheBar(page).getByRole("heading", { name: "In the bar · 10" })).toBeVisible();
      expect(await order(page)).toEqual(MOCKUP_ROW);
      const texts = await page
        .locator("[data-edit-key] [data-key-text]")
        .evaluateAll((spans) => spans.map((span) => span.textContent ?? ""));
      expect(texts).toEqual(["esc", "ctrl", "tab", "⇧tab", "^C", "^D", "Arrow keys", "Paste", "|", "~"]);
      // Reordering needs no Edit; removing does.
      await expect(page.getByRole("button", { name: "Reorder Escape" })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
      const pills = addKeys(page).getByRole("button");
      await expect(pills.first()).toBeVisible();
      await Promise.all(
        ["Add Option", "Add Control Z", "Add Control L", "Add Control R"].map((name) =>
          expect(addKeys(page).getByRole("button", { name, exact: true })).toBeVisible(),
        ),
      );
      await expect(addKeys(page).getByRole("button", { name: "Add Control L" })).toHaveText("^L");
    });

    test("a drag in the list reorders the bar at once and the order survives a reload", async ({ page }) => {
      await openKeyBar(page);
      const moving = await page.locator('[data-edit-key="esc"]').boundingBox();
      const landing = await page.locator('[data-edit-key="tab"]').boundingBox();
      if (moving === null || landing === null) throw new Error("the list rows were not drawn");
      await page.mouse.move(moving.x + moving.width - 20, moving.y + moving.height / 2);
      await page.mouse.down();
      await page.mouse.move(landing.x + landing.width - 20, landing.y + landing.height - 4, { steps: 12 });
      await page.mouse.up();
      await expect.poll(() => order(page)).toEqual(["ctrl", "tab", "esc", ...MOCKUP_ROW.slice(3)]);
      expect((await barNames(hero(page))).slice(0, 3)).toEqual(["Control", "Tab", "Escape"]);
      await expect.poll(() => stored(page, MOCKUP_ROW)).toEqual(["ctrl", "tab", "esc", ...MOCKUP_ROW.slice(3)]);
      await page.reload();
      await openSettingsSection(page, "Key bar");
      await expect.poll(() => order(page)).toEqual(["ctrl", "tab", "esc", ...MOCKUP_ROW.slice(3)]);
    });

    test("the grip moves a key with the keyboard", async ({ page }) => {
      await openKeyBar(page);
      await page.getByRole("button", { name: "Reorder Control", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(inTheBar(page).locator('p[aria-live="polite"]')).toContainText("Control picked up");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Enter");
      await expect(inTheBar(page).locator('p[aria-live="polite"]')).toContainText(
        "Control dropped at position 1 of 10",
      );
      expect((await order(page)).slice(0, 2)).toEqual(["ctrl", "esc"]);
      expect((await barNames(hero(page))).slice(0, 2)).toEqual(["Control", "Escape"]);
    });

    test("Add keys and Edit's remove change the bar at once and persist", async ({ page }) => {
      await openKeyBar(page);
      await addKeys(page).getByRole("button", { name: "Add Option", exact: true }).click();
      await expect(inTheBar(page).getByRole("heading", { name: "In the bar · 11" })).toBeVisible();
      expect(await order(page)).toContain("alt");
      await expect(addKeys(page).getByRole("button", { name: "Add Option", exact: true })).toHaveCount(0);
      expect(await barNames(hero(page))).toContain("Option");

      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByRole("button", { name: "Remove Escape", exact: true }).click();
      await page.getByRole("button", { name: "Done", exact: true }).first().click();
      await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
      expect(await order(page)).not.toContain("esc");
      expect(await barNames(hero(page))).not.toContain("Escape");
      await expect(addKeys(page).getByRole("button", { name: "Add Escape", exact: true })).toBeVisible();
      const drawn = await order(page);
      await expect.poll(() => stored(page, [...MOCKUP_ROW, "alt"])).toEqual(drawn);

      await page.reload();
      await openSettingsSection(page, "Key bar");
      await expect(inTheBar(page).getByRole("heading", { name: "In the bar · 10" })).toBeVisible();
      expect(await order(page)).toContain("alt");
      expect(await order(page)).not.toContain("esc");
    });
  });
}

test.describe("the terminal's bar", () => {
  test.use({ serviceWorkers: "block", ...PHONE });

  test("draws the mockup's row on a fresh phone, and a key added in Settings", async ({ page }) => {
    await openKeyBar(page);
    await addKeys(page).getByRole("button", { name: "Add Option", exact: true }).click();
    await expect.poll(() => stored(page, [...MOCKUP_ROW, "alt"])).toContain("alt");
    await openPhoneTerminal(page);
    const names = await barNames(keysBar(page).getByRole("group", { name: "Keys" }));
    expect(names.slice(0, MOCKUP_NAMES.length)).toEqual(MOCKUP_NAMES);
    expect(names).toContain("Option");
    // Paste is in the person's row, so it is drawn there and only there.
    expect(names.filter((name) => name === "Paste")).toHaveLength(1);
  });
});
