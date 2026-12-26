import { DURATION, EASE } from "@doriface/ui";
import type { Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { paneOf, seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

const shell = (name: string): string => {
  const address = startShell("host", `slot-${name}`);
  shells.push(address);
  return address;
};

/** Split | After: the split tab holds two panes, and the tab after it shows where the new tab is put. */
async function openSplit(page: Page): Promise<{ readonly left: string; readonly right: string }> {
  const [left, right, after] = [shell("left"), shell("right"), shell("after")];
  seedLayout([
    {
      id: "tb-split",
      name: "Split",
      root: [
        { pane: "p-left", terminal: left },
        { pane: "p-right", terminal: right },
      ],
    },
    { id: "tb-after", name: "After", root: [{ pane: "p-after", terminal: after }] },
  ]);
  await page.goto("/");
  await expect(paneOf(page, right)).toBeVisible({ timeout: 15_000 });
  return { left, right };
}

async function focusPane(page: Page, address: string): Promise<void> {
  await paneOf(page, address).locator("[data-terminal]").getByRole("textbox").focus();
  await expect(paneOf(page, address)).toHaveAttribute("data-focused", "true");
}

/** Presses the pane's header and carries it, in small steps as a hand does, over the tab strip. */
async function carryToStrip(page: Page, address: string): Promise<void> {
  const title = await laidOutBox(paneOf(page, address).locator("header h2"));
  const strip = await laidOutBox(page.getByRole("tablist", { name: "Tabs" }));
  await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(strip.x + strip.width * 0.6, strip.y + strip.height / 2, { steps: 16 });
}

const ids = (page: Page) =>
  page
    .locator("[data-tab-scroll] [data-tab-id]")
    .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-tab-id")));
const selected = (page: Page, id: string) => page.locator(`[data-tab-id="${id}"] [role="tab"]`);

test("a pane carried to the strip shows a hollow tab where it will land, and lands there without taking focus", async ({
  page,
}) => {
  const { left, right } = await openSplit(page);
  await focusPane(page, left);

  await carryToStrip(page, right);
  const slot = page.locator("[data-tab-drop-slot]");
  await expect(slot).toHaveText("Move to new tab");
  await expect(slot).toHaveCSS("border-radius", "10px");
  await expect(paneOf(page, left)).toHaveCSS("border-radius", "10px");
  await atRest(page);
  const [split, hollow, after] = await Promise.all([
    laidOutBox(page.locator('[data-tab-id="tb-split"]')),
    laidOutBox(slot),
    laidOutBox(page.locator('[data-tab-id="tb-after"]')),
  ]);
  // The gap opens right after the split tab, and the tab after it makes room.
  expect(hollow.x).toBeGreaterThanOrEqual(split.x + split.width - 1);
  expect(after.x).toBeGreaterThanOrEqual(hollow.x + hollow.width - 1);

  await page.mouse.up();
  await expect(page.getByText("Moved to a new tab")).toBeVisible();
  await expect(slot).toHaveCount(0);
  await expect.poll(() => ids(page)).toHaveLength(3);
  const [first, made, last] = await ids(page);
  expect([first, last]).toEqual(["tb-split", "tb-after"]);
  await atRest(page);
  // The new tab sits exactly where the hollow tab was.
  const landed = await laidOutBox(page.locator(`[data-tab-id="${made}"]`));
  expect(Math.abs(landed.x - hollow.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(landed.y - hollow.y)).toBeLessThanOrEqual(2);
  // The moved pane did not have focus: the split tab stays in view, with the same pane focused.
  await expect(selected(page, "tb-split")).toHaveAttribute("aria-selected", "true");
  await expect(paneOf(page, left)).toHaveAttribute("data-focused", "true");
  await expect(paneOf(page, right)).toBeHidden();
});

test("the pane's new tab travels in from the pane over --duration-split on --ease-enter, in a production build too", async ({
  page,
}) => {
  const { right } = await openSplit(page);
  // Every script motion a tab starts, with the timing it was given: the arrival reads its tokens from the stylesheet, which
  // a production build minifies (240ms is written .24s), so a unit-blind read played it in a quarter of a millisecond.
  await page.evaluate(() => {
    const seen: { duration: unknown; easing: unknown }[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function watched(this: Element, ...args: Parameters<Element["animate"]>) {
      const [, timing] = args;
      if (this.hasAttribute("data-tab-id") && typeof timing === "object")
        seen.push({ duration: timing.duration, easing: timing.easing });
      return animate.apply(this, args);
    };
    Object.assign(window, { tabArrivals: seen });
  });

  await carryToStrip(page, right);
  await expect(page.locator("[data-tab-drop-slot]")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByText("Moved to a new tab")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { tabArrivals: unknown[] }).tabArrivals))
    .toEqual([{ duration: DURATION.split, easing: EASE.enter }]);
});

test("a focused pane carried to the strip takes focus with it into its new tab", async ({ page }) => {
  const { left, right } = await openSplit(page);
  await focusPane(page, right);

  await carryToStrip(page, right);
  await expect(page.locator("[data-tab-drop-slot]")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByText("Moved to a new tab")).toBeVisible();
  await expect.poll(() => ids(page)).toHaveLength(3);
  const made = (await ids(page))[1] ?? "";
  await expect(selected(page, made)).toHaveAttribute("aria-selected", "true");
  await expect(paneOf(page, right)).toHaveAttribute("data-focused", "true");
  await expect(paneOf(page, left)).toBeHidden();
});
