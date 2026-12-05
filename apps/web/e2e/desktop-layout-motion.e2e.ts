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

/** The timings of the moves the pane holding `terminal` plays now (its placed box, the tab panel's own child). */
const paneMoves = (terminal: Locator): Promise<{ duration: number; easing: string }[]> =>
  terminal.evaluate((element) =>
    (element.closest('[role="tabpanel"] > div')?.getAnimations() ?? []).map((motion) => {
      const timing = motion.effect?.getTiming();
      return { duration: Number(timing?.duration), easing: String(timing?.easing) };
    }),
  );

/** A tab of two panes side by side: one whose program logs each pty size, and a shell. */
async function open(page: Page) {
  const logger = sizeLogger("layout-motion");
  const other = startShell("host", "layout-other");
  shells.push(logger.address, other);
  seedLayout([
    {
      id: "tb-motion",
      root: [
        { pane: "p-log", terminal: logger.address, weight: 0.5 },
        { pane: "p-other", terminal: other, weight: 0.5 },
      ],
    },
  ]);
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${logger.address}"]`);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
  await atRest(page);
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
  expect(await paneMoves(terminal)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
});

test("a zoom and its undoing each move the pane over 200 ms, one size each, and the hidden pane fades back", async ({
  page,
}) => {
  const { logger, other, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  await pane.getByRole("button", { name: "Zoom pane" }).click();
  expect(await paneMoves(terminal)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
  await pane.getByRole("button", { name: "Show every pane" }).click();
  expect(await paneMoves(terminal)).toContainEqual(LAYOUT);
  expect(await paneMoves(page.locator(`[data-terminal="${other}"]`))).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 2);
});

test("closing the pane beside it grows the pane over 200 ms, and its program hears one size", async ({ page }) => {
  const { logger, other, terminal } = await open(page);
  const before = logger.sizes().length;
  await paneOf(page, other).getByRole("button", { name: "Close pane" }).click();
  expect(await paneMoves(terminal)).toContainEqual(LAYOUT);
  await landed(page, logger, terminal, before + 1);
});

test("a zoom pressed again mid-move turns the pane around where it is drawn, and the program hears no size", async ({
  page,
}) => {
  const { logger, terminal, pane } = await open(page);
  const before = logger.sizes().length;
  // Each frame: the right edge of what the pane shows (its box, less what its clip hides).
  await terminal.evaluate((element) => {
    const placed = element.closest('[role="tabpanel"] > div');
    const edges: number[] = [];
    Reflect.set(window, "__edges", edges);
    const sample = (): void => {
      if (placed instanceof HTMLElement) {
        const box = placed.getBoundingClientRect();
        const clip = /inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(getComputedStyle(placed).clipPath)?.[1] ?? "0px";
        const [top = "0", right = top] = clip.trim().split(/\s+/);
        edges.push(box.right - Number.parseFloat(right));
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await pane.getByRole("button", { name: "Zoom pane" }).click();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await pane.getByRole("button", { name: "Show every pane" }).click();
  await atRest(page);
  const edges = await page.evaluate(() => Reflect.get(window, "__edges") as number[]);
  const steps = edges.slice(1).map((edge, at) => Math.abs(edge - (edges[at] ?? edge)));
  // A frame moves the edge at most a third of the 700 px the zoom travels; a jump to either end of a move is more.
  expect(steps.filter((step) => step > 240)).toEqual([]);
  await landed(page, logger, terminal, before);
});

test.describe("under reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("a zoom moves nothing, and the program still hears one size", async ({ page }) => {
    const { logger, terminal, pane } = await open(page);
    const before = logger.sizes().length;
    await pane.getByRole("button", { name: "Zoom pane" }).click();
    expect(await paneMoves(terminal)).toEqual([]);
    await landed(page, logger, terminal, before + 1);
  });
});
