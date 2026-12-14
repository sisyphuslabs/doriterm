import type { Locator, Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { paneOf, seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { sizeLogger } from "./pty-sizes.ts";

// A desktop split, close and zoom move the panes over 200 ms on the layout curve (DESIGN.md 6; #3459 U2) instead of
// snapping, and the terminal in a moving pane keeps its grid until the move ends: its program hears one size per move.
// A second command during a move turns the pane around where it is drawn. Under reduced motion nothing travels.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) {
    try {
      hcOn("host", ["kill", address]);
    } catch (error) {
      // A pane the test closed ended its shell already.
      if (!(error instanceof Error && error.message.includes('"kind":"not_found"'))) throw error;
    }
  }
});

const LAYOUT = { duration: 200, easing: "cubic-bezier(0.22, 0.61, 0.12, 1)" };

/**
 * Records, from page load, every move a placed pane (a tab panel's own child) starts: the terminal it holds and its
 * timing. The split and the close wait on a host round trip before the layout changes, so the moves are recorded as
 * they start rather than looked for once after the click.
 */
const RECORD_PANE_MOVES = `{
  const animate = Element.prototype.animate;
  window.__paneMoves = [];
  Element.prototype.animate = function (keyframes, options) {
    if (this.parentElement?.getAttribute("role") === "tabpanel") {
      window.__paneMoves.push({
        terminal: this.querySelector("[data-terminal]")?.getAttribute("data-terminal") ?? "",
        duration: Number(typeof options === "number" ? options : options?.duration),
        easing: String(typeof options === "object" ? options?.easing : "linear"),
      });
    }
    return animate.call(this, keyframes, options);
  };
}`;

/** The timings of the moves recorded so far on the pane holding `address`. */
const movesOf = (page: Page, address: string): Promise<{ duration: number; easing: string }[]> =>
  page.evaluate(
    (wanted) =>
      (Reflect.get(window, "__paneMoves") as { terminal: string; duration: number; easing: string }[])
        .filter((move) => move.terminal === wanted)
        .map(({ duration, easing }) => ({ duration, easing })),
    address,
  );

const forgetMoves = (page: Page): Promise<void> =>
  page.evaluate(() => void (Reflect.get(window, "__paneMoves") as unknown[]).splice(0));

/** A tab of two panes side by side (one whose program logs each pty size, and a shell), and a second tab of one shell. */
async function open(page: Page) {
  const logger = sizeLogger("layout-motion");
  const other = startShell("host", "layout-other");
  const second = startShell("host", "layout-second");
  shells.push(logger.address, other, second);
  seedLayout([
    {
      id: "tb-motion",
      name: "motion",
      root: [
        { pane: "p-log", terminal: logger.address, weight: 0.5 },
        { pane: "p-other", terminal: other, weight: 0.5 },
      ],
    },
    { id: "tb-second", name: "second", root: [{ pane: "p-second", terminal: second }] },
  ]);
  await page.addInitScript(RECORD_PANE_MOVES);
  await page.goto("/");
  await page
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab", { name: /motion/ })
    .click();
  const terminal = page.locator(`[data-terminal="${logger.address}"]`);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
  await atRest(page);
  await forgetMoves(page);
  return { logger, other, terminal, pane: paneOf(page, logger.address) };
}

/**
 * Waits for the move to land and for the program to have heard `sizes` sizes in all, then checks it still has two frames
 * on: the grid hold sends its one size two frames after the last move ends (grid-hold.ts), so a second would be there.
 */
async function landed(
  page: Page,
  logger: ReturnType<typeof sizeLogger>,
  terminal: Locator,
  sizes: number,
): Promise<void> {
  await atRest(page);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
  await expect.poll(() => logger.sizes().length, { timeout: 15_000 }).toBe(sizes);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(logger.sizes().length).toBe(sizes);
}

test("a split on desktop moves the pane it halves over 200 ms, and its program hears one size", async ({ page }) => {
  const { logger, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  await pane.getByRole("button", { name: "Split right" }).click();
  await expect.poll(() => movesOf(page, logger.address)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
});

test("a zoom and its undoing each move the pane over 200 ms, one size each, and the hidden pane fades back", async ({
  page,
}) => {
  const { logger, other, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  await pane.getByRole("button", { name: "Zoom pane" }).click();
  await expect.poll(() => movesOf(page, logger.address)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
  await forgetMoves(page);
  await pane.getByRole("button", { name: "Show every pane" }).click();
  await expect.poll(() => movesOf(page, logger.address)).toContainEqual(LAYOUT);
  await expect.poll(() => movesOf(page, other)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 2);
});

test("closing the pane beside it grows the pane over 200 ms, and its program hears one size", async ({ page }) => {
  const { logger, other, terminal } = await open(page);
  const before = logger.sizes().length;
  await paneOf(page, other).getByRole("button", { name: "Close pane" }).click();
  await expect.poll(() => movesOf(page, logger.address)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
});

test("a zoom pressed again mid-move turns the pane around where it is drawn, and the program hears no size", async ({
  page,
}) => {
  const { logger, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  // Each frame: the right edge of what the pane shows (its box, less what its clip hides), with its timestamp so a
  // dropped rAF on a slow runner is normalised per 60 Hz slot rather than mistaken for a snap.
  await terminal.evaluate((element) => {
    const placed = element.closest('[role="tabpanel"] > div');
    const frames: { readonly t: number; readonly edge: number }[] = [];
    Reflect.set(window, "__frames", frames);
    const sample = (t: number): void => {
      if (placed instanceof HTMLElement) {
        const box = placed.getBoundingClientRect();
        const clip = /inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(getComputedStyle(placed).clipPath)?.[1] ?? "0px";
        const [top = "0", right = top] = clip.trim().split(/\s+/);
        frames.push({ t, edge: box.right - Number.parseFloat(right) });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await pane.getByRole("button", { name: "Zoom pane" }).click();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // Pressed while the pane still moves: a click() would wait for the moving button to come to rest first.
  await pane.getByRole("button", { name: "Show every pane" }).dispatchEvent("click");
  await atRest(page);
  const frames = await page.evaluate(
    () => Reflect.get(window, "__frames") as readonly { readonly t: number; readonly edge: number }[],
  );
  const steps = frames.slice(1).map((frame, at) => {
    const prev = frames[at] ?? frame;
    const slots = Math.max(1, (frame.t - prev.t) / 16.7);
    return Math.abs(frame.edge - prev.edge) / slots;
  });
  // A 60 Hz slot moves the edge at most a third of the 700 px the zoom travels; a jump to either end of a move is more.
  expect(steps.filter((step) => step > 240)).toEqual([]);
  await landed(page, logger, terminal, before);
});

// Every tab stays mounted, hidden: a tab left with a zoomed pane is laid out unzoomed while hidden and zoomed again when
// it is shown. Neither is a move anyone sees, so neither plays one, nor holds the terminals of the tab in view.
test("leaving a tab with a zoomed pane and coming back moves no pane and holds no terminal", async ({ page }) => {
  const { logger, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  await pane.getByRole("button", { name: "Zoom pane" }).click();
  await landed(page, logger, terminal, before + 1);
  await forgetMoves(page);
  const tabs = page.getByRole("tablist", { name: "Tabs" });
  await tabs.getByRole("tab", { name: /second/ }).click();
  await atRest(page);
  await tabs.getByRole("tab", { name: /motion/ }).click();
  await expect(pane.getByRole("button", { name: "Show every pane" })).toBeVisible();
  await atRest(page);
  const recorded = await page.evaluate(() => Reflect.get(window, "__paneMoves") as unknown[]);
  expect(recorded).toEqual([]);
  await landed(page, logger, terminal, before + 1);
});

test.describe("under reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("a zoom moves nothing, and the program still hears one size", async ({ page }) => {
    const { logger, terminal, pane } = await open(page);
    const before = logger.sizes().length;
    await pane.getByRole("button", { name: "Zoom pane" }).click();
    await landed(page, logger, terminal, before + 1);
    expect(await movesOf(page, logger.address)).toEqual([]);
  });
});
