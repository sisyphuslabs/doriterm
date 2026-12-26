// herdr-app's tab strip (herdrdev/herdr-app 4ed0efd3, defaults/mods/tabs/main.js), the #466 round-3 items 5, 7, 8 and 9.
import type { Page } from "@playwright/test";
import { agentRow, endAgent, startAgent, startShell } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openFour, selectedIndex, strip, tabNumberChord, tabOf, tabs } from "./tab-strip.ts";

endOwnTerminals();

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const newTab = (page: Page) => page.getByRole("button", { name: "New tab", exact: true });

test("5: + sits outside the scrolling tabs, so with 22 tabs it stays in view and the tabs scroll", async ({ page }) => {
  // Seed the space on the core, then wait for adoption to show it before adding the tab whose scroll we check.
  const seeded = 21;
  Array.from({ length: seeded }, (_, index) => startShell("host", `strip-shell-${index + 1}`));
  await page.goto("/");
  await tabs(page)
    .nth(seeded - 1)
    .waitFor();
  await openNewTerminal(page);
  await expect(tabs(page)).toHaveCount(22);

  const plus = newTab(page);
  expect(await plus.evaluate((button) => button.closest('[role="tablist"]') === null)).toBe(true);
  // In the window and the topmost element at its centre: nothing covers it and it has not scrolled away.
  const box = await plus.boundingBox();
  if (box === null) throw new Error("New tab has no box");
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? null,
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hit).toBe("New tab");

  // The ordinary tabs scroll inside the strip; pinned ones (#1561) sit before them, out of the scroller.
  const list = await strip(page)
    .locator("[data-tab-scroll]")
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        overflows: element.scrollWidth > element.clientWidth,
        overflowX: style.overflowX,
        scrollbarWidth: style.scrollbarWidth,
      };
    });
  expect(list).toEqual({ overflows: true, overflowX: "auto", scrollbarWidth: "thin" });
  // The newest tab is the selected one, scrolled into view rather than past the strip's end (fractional tab widths
  // can leave a sub-pixel sliver clipped, hence not 1).
  await expect(
    strip(page)
      .locator("[data-tab-id]")
      .filter({ has: page.getByRole("tab", { selected: true }) }),
  ).toBeInViewport({
    ratio: 0.9,
  });
});

test("7: + opens the new menu (a terminal, the agents hc can start under it, a file); Ctrl+Shift+T stays a new tab", async ({
  page,
}) => {
  await page.goto("/");
  await openNewTerminal(page);
  const before = await tabs(page).count();

  await newTab(page).click();
  const terminal = page.getByRole("menu").getByRole("menuitem", { name: /^Terminal/ });
  await terminal.hover();
  const agents = page.getByRole("menu").filter({ hasText: "Start an agent" });
  await expect(agents).toBeVisible();
  // The agents come from hc's templates; this host's list has loaded once Checking is gone.
  await expect(agents.getByText("Checking installed agents…")).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(before);

  await terminal.click();
  await expect(tabs(page)).toHaveCount(before + 1);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("8: the wheel over the strip wraps at the ends, as tab.next and tab.prev", async ({ page }) => {
  await openFour(page);
  await tabs(page).nth(3).click();
  await expect.poll(() => selectedIndex(page)).toBe(3);
  await strip(page).hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(() => selectedIndex(page)).toBe(0);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => selectedIndex(page)).toBe(3);
});

/** A sideways two-finger swipe with momentum, as a MacBook trackpad delivers it over the strip: [deltaX, deltaY]. Its
 * start, end and momentum tail lean vertical by a point or two (#3671). */
const SWIPE: readonly (readonly [number, number])[] = [
  [1, 2],
  [2, 2],
  [9, 3],
  [24, 4],
  [31, 3],
  [18, 2],
  [6, 2],
  [2, 2],
  [1, 2],
  [1, 1],
  [0, 1],
];

/** A trackpad event as Chromium on macOS gives it: [deltaX, deltaY, wheelDeltaY], deltaY whole points, wheelDeltaY -3 × it. */
const trackpad = (deltaX: number, deltaY: number) => [deltaX, deltaY, Math.trunc(-3 * deltaY)] as const;

/** 22 tabs, the first selected and in view; the strip at rest, room left to scroll right. */
async function overflowingStrip(page: Page) {
  const seeded = 21;
  Array.from({ length: seeded }, (_, index) => startShell("host", `wheel-shell-${index + 1}`));
  await page.goto("/");
  await tabs(page)
    .nth(seeded - 1)
    .waitFor();
  await openNewTerminal(page);
  await expect(tabs(page)).toHaveCount(22);
  await page.keyboard.press(await tabNumberChord(page, 1));
  await expect.poll(() => selectedIndex(page)).toBe(0);
  const scroller = strip(page).locator("[data-tab-scroll]");
  await expect(tabs(page).nth(0)).toBeInViewport();
  const start = await scroller.evaluate((element) => element.scrollLeft);
  return { scroller, start };
}

test("8b: a trackpad's sideways swipe scrolls the strip 1:1 and selects nothing (#3671)", async ({ page }) => {
  const { scroller, start } = await overflowingStrip(page);
  const room = await scroller.evaluate((element) => element.scrollWidth - element.clientWidth - element.scrollLeft);
  const swiped = SWIPE.reduce((sum, [deltaX]) => sum + deltaX, 0);
  expect(room).toBeGreaterThan(swiped);
  await strip(page).hover();
  // One event after another, as the fingers deliver them.
  await SWIPE.reduce<Promise<void>>(
    (previous, [deltaX, deltaY]) => previous.then(() => page.mouse.wheel(deltaX, deltaY)),
    Promise.resolve(),
  );
  // Exactly the fingers' travel: no tab stepped (which scrolled the strip to it), nothing applied twice.
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(start + swiped);
  expect(await selectedIndex(page)).toBe(0);
});

test("8c: on a Mac, a trackpad gesture over the strip never selects a tab, and a wheel notch selects one (#3671)", async ({
  page,
}) => {
  const { scroller, start } = await overflowingStrip(page);
  // The strip reads the platform at each wheel, so the Mac's device sign applies from here on.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel", configurable: true }),
  );
  // As Chromium on macOS delivers them: a trackpad's deltaY is whole points with wheelDeltaY -3 × it; a notch's deltaY is
  // the accelerated line count × 40, its wheelDeltaY the notch's 120.
  const fire = (events: readonly (readonly [number, number, number])[]) =>
    strip(page).evaluate((list, wheels) => {
      for (const [deltaX, deltaY, wheelDeltaY] of wheels) {
        const event = new WheelEvent("wheel", { deltaX, deltaY, deltaMode: 0, bubbles: true, cancelable: true });
        Object.defineProperty(event, "wheelDeltaY", { value: wheelDeltaY });
        list.dispatchEvent(event);
      }
    }, events);

  await fire([
    ...SWIPE.map(([deltaX, deltaY]) => trackpad(deltaX, deltaY)),
    trackpad(0, 4),
    trackpad(0, 12),
    trackpad(0, 30),
  ]);
  expect(await selectedIndex(page)).toBe(0);
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBe(start);

  await fire([[0, 4.000244140625, -120]]);
  await expect.poll(() => selectedIndex(page)).toBe(1);
});

test("9: a tab is 29 px tall with radius 10, 3 px apart, its label capped at 170 px", async ({ page }) => {
  await openFour(page);
  await tabs(page).nth(0).click();
  const items = strip(page).locator("[data-tab-id]");
  const measured = await items.evaluateAll(async (elements) => {
    // A new tab arrives from scale(0.97) (motion-arrive), and a transform scales its box too: under load the newest tab's
    // arrival can still be running here, a frame short of 29 px (28.9994, #696). Its resting box is the one measured.
    await Promise.all(elements.flatMap((element) => element.getAnimations().map((animation) => animation.finished)));
    return elements.map((element) => {
      const rect = element.getBoundingClientRect();
      const label = element.querySelector('[role="tab"] span.truncate');
      return {
        left: rect.left,
        right: rect.right,
        height: rect.height,
        radius: getComputedStyle(element).borderTopLeftRadius,
        labelMax: label === null ? null : getComputedStyle(label).maxWidth,
      };
    });
  });
  for (const tab of measured) {
    expect.soft(tab.height).toBe(29);
    expect.soft(tab.radius).toBe("10px");
    expect.soft(tab.labelMax).toBe("170px");
  }
  for (let index = 1; index < measured.length; index += 1) {
    const gap = (measured[index]?.left ?? 0) - (measured[index - 1]?.right ?? 0);
    expect.soft(Math.round(gap)).toBe(3);
  }
});

test("9: an idle agent's tab draws no status glyph, as herdr-app's", async ({ page }) => {
  const address = startAgent("host", "idle-tab-agent", "idle");
  try {
    await page.goto("/");
    await agentRow(page, "idle-tab-agent", false).click({ timeout: 20_000 });
    const tab = await tabOf(page, address);
    await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
    await expect(tab.getByRole("img", { name: /^(Idle|Unknown)$/ })).toHaveCount(0);
  } finally {
    endAgent("host", address);
  }
});
