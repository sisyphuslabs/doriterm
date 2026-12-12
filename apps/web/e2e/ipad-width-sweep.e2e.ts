// An iPad's window resized live across the width tiers, as Split View, Slide Over and Stage Manager resize it (#3459 P1,
// design 3.9): the screen keeps its size and only the window moves, a step at a time with no event at the end. The
// shell and the terminal's grid keep their shape while the window moves; once it has been still for a moment the tier
// settles once and the grid reaches the host in one RESIZE frame. A gesture overtaken by the next settles nothing.
// The page's clock is paused through each drag, so "still" is a step of the test, not a race with a loaded machine.
import type { Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startIdleShell } from "./agents.ts";
import { sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

/** iPad Air 11-inch (M2) in landscape, CSS px: Split View gives about 2/3, 1/2 and 1/3 of its width. */
const SCREEN = { width: 1180, height: 820 } as const;
const WIDTHS = { full: 1180, twoThirds: 780, half: 586, third: 375 } as const;

test.use({
  serviceWorkers: "block",
  hasTouch: true,
  isMobile: true,
  viewport: { width: SCREEN.width, height: SCREEN.height },
  screen: SCREEN,
});

/** Counts every terminal view the page adds to the document: a view built again after a resize is one more. */
const COUNT_VIEWS = `{
  window.viewsAdded = 0;
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node instanceof Element)
          window.viewsAdded += (node.matches("[data-terminal]") ? 1 : 0) + node.querySelectorAll("[data-terminal]").length;
  }).observe(document, { subtree: true, childList: true });
}`;

interface Counts {
  readonly views: number;
  readonly resizes: number;
  readonly attaches: number;
}

async function counts(page: Page, socket: HcSocket): Promise<Counts> {
  return {
    views: await page.evaluate(() => (window as unknown as { viewsAdded: number }).viewsAdded),
    resizes: socket.sentFrames().filter((frame) => frame[4] === FrameKind.Resize).length,
    attaches: socket.sent().filter((text) => text.includes('"method":"terminal.attach"')).length,
  };
}

const since = (now: Counts, before: Counts): Counts => ({
  views: now.views - before.views,
  resizes: now.resizes - before.resizes,
  attaches: now.attaches - before.attaches,
});

/** The window dragged through `widths` 24 px a step, as a finger drags the Split View divider, with the clock held. */
async function drag(page: Page, widths: readonly number[]): Promise<void> {
  for (let leg = 1; leg < widths.length; leg += 1) {
    const [from, to] = [widths[leg - 1] ?? 0, widths[leg] ?? 0];
    const steps = Math.max(1, Math.round(Math.abs(to - from) / 24));
    for (let step = 1; step <= steps; step += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one width after another, in order, as the divider moves
      await page.setViewportSize({ width: Math.round(from + ((to - from) * step) / steps), height: SCREEN.height });
    }
  }
}

/**
 * Lets go: the clock runs again in real time, so the settle and the frames after it are the page's own (a clock run
 * forward fires those frames with no layout between them, and hid a second resize sent from a box not laid out yet).
 */
async function letGo(page: Page): Promise<void> {
  await page.clock.resume();
}

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

async function openOnIpad(page: Page): Promise<{ readonly socket: HcSocket; readonly address: string }> {
  const address = startIdleShell("host", `sweep-${crypto.randomUUID().slice(0, 6)}`);
  shells.push(address);
  seedLayout([{ id: "tb-sweep", root: [{ pane: "ps", terminal: address, weight: 1 }] }]);
  const socket = await routeHcSocket(page);
  await page.addInitScript(COUNT_VIEWS);
  await page.clock.install();
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await expect(terminal).toContainText("$", { timeout: 20_000 });
  await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
  await page.clock.pauseAt(Date.now() + 1_000);
  return { socket, address };
}

test("one sweep across the desktop tiers builds no view again and resizes the terminal once, when it settles", async ({
  page,
}) => {
  const { socket, address } = await openOnIpad(page);
  const terminal = page.locator(`[data-terminal="${address}"]`);
  const before = await counts(page, socket);
  // Full width to 2/3 (wide to medium): the grid holds through every step.
  await drag(page, [WIDTHS.full, WIDTHS.twoThirds]);
  expect(since(await counts(page, socket), before)).toEqual({ views: 0, resizes: 0, attaches: 0 });
  await letGo(page);
  await expect.poll(async () => (await counts(page, socket)).resizes - before.resizes, { timeout: 10_000 }).toBe(1);
  await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
  expect(since(await counts(page, socket), before)).toEqual({ views: 0, resizes: 1, attaches: 0 });
});

test("quick crossings back and forth settle at the last width only: no resize for a width only passed", async ({
  page,
}) => {
  const { socket, address } = await openOnIpad(page);
  const terminal = page.locator(`[data-terminal="${address}"]`);
  const before = await counts(page, socket);
  await drag(page, [WIDTHS.full, WIDTHS.twoThirds, WIDTHS.full, WIDTHS.twoThirds, WIDTHS.full]);
  expect(since(await counts(page, socket), before)).toEqual({ views: 0, resizes: 0, attaches: 0 });
  await letGo(page);
  await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
  // Back where it began: the grid never changed, so the host hears nothing at all.
  expect(since(await counts(page, socket), before)).toEqual({ views: 0, resizes: 0, attaches: 0 });
});

test("a sweep to Slide Over's width swaps to the phone shell once, at its end, and sends the host no resize", async ({
  page,
}) => {
  const { socket, address } = await openOnIpad(page);
  const before = await counts(page, socket);
  const rail = page.locator("aside[data-rail]");
  await drag(page, [WIDTHS.full, WIDTHS.twoThirds, WIDTHS.half, WIDTHS.third]);
  // Mid-gesture the wide desktop shell stays: its terminal still shown, and no rail of the medium tier it passed through.
  await expect(rail).toHaveCount(0);
  await expect(page.locator(`[data-terminal="${address}"]`)).toBeVisible();
  expect(since(await counts(page, socket), before)).toEqual({ views: 0, resizes: 0, attaches: 0 });
  await letGo(page);
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 15_000 });
  expect((await counts(page, socket)).resizes - before.resizes).toBe(0);
});

test("the swap to the phone shell lands with one fade at the settle, none while the window moves (#3581)", async ({
  page,
}) => {
  await openOnIpad(page);
  await page.evaluate(() => {
    const seen: { opacity: string | null; duration: unknown }[] = [];
    (window as unknown as { landings: typeof seen }).landings = seen;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames, options) {
      if (this.id === "root")
        seen.push({
          opacity: Array.isArray(frames) ? String(frames[0]?.["opacity"] ?? null) : null,
          duration: typeof options === "object" ? options.duration : options,
        });
      return animate.call(this, frames, options);
    };
  });
  const landings = () => page.evaluate(() => (window as unknown as { landings: unknown[] }).landings);
  await drag(page, [WIDTHS.full, WIDTHS.twoThirds, WIDTHS.half, WIDTHS.third]);
  expect(await landings()).toEqual([]);
  await letGo(page);
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(landings).toEqual([{ opacity: "0", duration: 200 }]);
});

test("a hardware keyboard's shortcuts work in the touch layout, at full width and in Slide Over", async ({ page }) => {
  await openOnIpad(page);
  await page.clock.resume();
  const palette = page.getByRole("dialog");
  const paletteOpensAt = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: SCREEN.height });
    await page.keyboard.press("Control+Shift+P");
    await expect(palette).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
  };
  await paletteOpensAt(WIDTHS.full);
  await paletteOpensAt(WIDTHS.third);
});
