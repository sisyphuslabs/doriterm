// Two moves of a terminal's box at once (#3459 P1 with U5's grid hold): a window resized by its edge (Stage Manager, a
// desktop window) while a divider is dragged. The grid hold settles only once both have ended: letting go of the divider
// mid-resize sends nothing, and each terminal sends the host one size when the window stops. A local grid follows the
// divider as it moves (live resize) and holds while the window does. The page's clock is held through the moves, so "the
// window stopped" is a step of the test, not a pause on a loaded runner.
import type { Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startShell } from "./agents.ts";
import { gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

const HEIGHT = 900;
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: HEIGHT } });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

async function openSplit(page: Page) {
  const addresses = [startShell("host", "overlap-left"), startShell("host", "overlap-right")] as const;
  shells.push(...addresses);
  seedLayout([
    {
      id: "tb-overlap",
      root: [
        { pane: "p-l", terminal: addresses[0], weight: 0.6 },
        { pane: "p-r", terminal: addresses[1], weight: 0.4 },
      ],
    },
  ]);
  const link = await routeHcSocket(page);
  await page.clock.install();
  await page.goto("/");
  const terminals = addresses.map((address) => page.locator(`[data-terminal="${address}"]`));
  const agree = (): Promise<unknown> =>
    Promise.all(
      terminals.map((terminal, index) =>
        expect.poll(() => sizesAgree(addresses[index] ?? "", terminal), { timeout: 15_000 }).toBe("agree"),
      ),
    );
  await agree();
  const line = await page.locator('[role="separator"][data-container="tb-overlap"]').boundingBox();
  if (line === null) throw new Error("no divider");
  const at = { x: line.x + line.width / 2, y: line.y + line.height / 2 };
  await page.clock.pauseAt(Date.now() + 1_000);
  const grids = (): Promise<string[]> => Promise.all(terminals.map((terminal) => gridSize(terminal)));
  const frames = () => link.sentFrames().filter((frame) => frame[4] === FrameKind.Resize);
  const resizes = (): number => frames().length;
  const sent = resizes();
  const resizedChannels = () =>
    new Set(
      frames()
        .slice(sent)
        .map((frame) => frame.readUInt32LE(0)),
    ).size;
  const lineAt = async (): Promise<number> => {
    const box = await page.locator('[role="separator"][data-container="tb-overlap"]').boundingBox();
    return Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
  };
  /**
   * Whether every grid is the one its box fits, by wterm's rule: the grids have caught up with where their boxes are.
   * The rule reads the box's fractional width (WTerm._measureGridSize). clientWidth rounds it to a whole pixel, which
   * can fit one column more: off a Mac the cell is 10 px (fontPixels), and the left box's 509.688 px of content after
   * the -120 move fits 50 columns, where clientWidth reads 510 and fits 51.
   */
  const fitted = (): Promise<boolean> =>
    Promise.all(
      terminals.map((terminal) =>
        terminal.evaluate((element: HTMLElement) => {
          const style = getComputedStyle(element);
          const borders =
            (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
          const scrollbar = Math.max(0, element.offsetWidth - element.clientWidth - borders);
          const width =
            element.getBoundingClientRect().width -
            (Number.parseFloat(style.paddingLeft) || 0) -
            (Number.parseFloat(style.paddingRight) || 0) -
            borders -
            scrollbar;
          const cell = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
          let fit = Math.max(1, Math.floor(width / cell));
          while (fit > 1 && Math.round(fit * cell * devicePixelRatio) / devicePixelRatio > width) fit -= 1;
          const rows = element.querySelectorAll(".term-row:not(.term-scrollback-row)");
          return (rows[rows.length - 1]?.textContent?.length ?? 0) === fit;
        }),
      ),
    ).then((each) => each.every(Boolean));
  return { at, agree, grids, resizes, lineAt, fitted, before: await grids(), sent, resizedChannels };
}

/**
 * The width of the last `resize` the page has handled. Playwright's `setViewportSize` returns before Chromium dispatches
 * `resize`, and a settle the page schedules after a `page.clock.runFor` waits on the paused clock. This listener is added
 * after the app's (width-tier.ts asks for the window at start), so it runs once the app has scheduled its settle.
 */
async function watchResizes(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() =>
    addEventListener("resize", () => {
      document.documentElement.dataset["resized"] = String(innerWidth);
    }),
  );
  return () => page.evaluate(() => Number(document.documentElement.dataset["resized"] ?? 0));
}

test("a divider let go while the window is still resizing settles once, when the window stops: one size per terminal", async ({
  page,
}) => {
  const { at, agree, grids, resizes, lineAt, fitted, before, sent, resizedChannels } = await openSplit(page);

  const handledWidth = await watchResizes(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 60, at.y);
  await page.mouse.move(at.x - 120, at.y);
  // The local grids follow the divider (live resize) before the window starts to move: the line is past where the first
  // move put it, and each grid fits the box the second one gave it.
  await expect.poll(lineAt).toBeLessThan(at.x - 90);
  await expect.poll(fitted).toBe(true);
  const dragged = await grids();
  expect(dragged).not.toEqual(before);
  await page.setViewportSize({ width: 1400, height: HEIGHT });
  await page.setViewportSize({ width: 1360, height: HEIGHT });
  // The divider is let go; the window is still moving, so the hold stays on and the host hears nothing.
  await page.mouse.up();
  await page.setViewportSize({ width: 1320, height: HEIGHT });
  await page.setViewportSize({ width: 1280, height: HEIGHT });
  expect(resizes() - sent).toBe(0);
  // The window's move holds the grids where the divider left them.
  expect(await grids()).toEqual(dragged);

  // The animation clock can complete both settle frames before the browser delivers a resize observation.
  await expect.poll(handledWidth).toBe(1280);
  await page.clock.runFor(1_000);
  await page.clock.resume();
  await agree();
  await expect.poll(() => resizes() - sent, { timeout: 10_000 }).toBe(2);
  const after = await grids();
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  expect(resizes() - sent).toBe(2);
  expect(resizedChannels()).toBe(2);
});

test("a window that stops resizing while the divider is still held settles nothing until the divider is let go", async ({
  page,
}) => {
  const { at, agree, grids, resizes, lineAt, fitted, before, sent, resizedChannels } = await openSplit(page);
  const resized = await watchResizes(page);
  // Each step is waited for until the page has handled it (Playwright returns before Chromium dispatches `pointermove`
  // and `resize`), so what it schedules runs in the clock step after it, not once the clock resumes.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 60, at.y);
  await expect.poll(lineAt).toBeLessThan(at.x - 30);
  await page.setViewportSize({ width: 1400, height: HEIGHT });
  await page.setViewportSize({ width: 1360, height: HEIGHT });
  await expect.poll(resized).toBe(1360);
  // The window stops: its settle, and the frames after it, run while the divider is still held.
  await page.clock.runFor(1_000);
  await page.mouse.move(at.x - 120, at.y);
  await expect.poll(lineAt).toBeLessThan(at.x - 90);
  await page.clock.runFor(1_000);
  expect(resizes() - sent).toBe(0);
  // With the window still, the local grids follow the divider again (live resize): held, they would still be `before`.
  await expect.poll(fitted).toBe(true);
  expect(await grids()).not.toEqual(before);

  await page.mouse.up();
  await page.clock.resume();
  await agree();
  await expect.poll(() => resizes() - sent, { timeout: 10_000 }).toBe(2);
  expect(resizes() - sent).toBe(2);
  expect(resizedChannels()).toBe(2);
});
