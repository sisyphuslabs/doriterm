// Two moves of a terminal's box at once (#3459 P1 with U5's grid hold): a window resized by its edge (Stage Manager, a
// desktop window) while a divider is dragged. The grid hold settles only once both have ended: letting go of the divider
// mid-resize sends nothing, and each terminal sends the host one size when the window stops. The page's clock is held
// through the moves, so "the window stopped" is a step of the test, not a pause on a loaded runner.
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
  const resizes = (): number => link.sentFrames().filter((frame) => frame[4] === FrameKind.Resize).length;
  return { at, agree, grids, resizes, before: await grids(), sent: resizes() };
}

test("a divider let go while the window is still resizing settles once, when the window stops: one size per terminal", async ({
  page,
}) => {
  const { at, agree, grids, resizes, before, sent } = await openSplit(page);

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 60, at.y);
  await page.mouse.move(at.x - 120, at.y);
  await page.setViewportSize({ width: 1400, height: HEIGHT });
  await page.setViewportSize({ width: 1360, height: HEIGHT });
  // The divider is let go; the window is still moving, so the hold stays on and the host hears nothing.
  await page.mouse.up();
  await page.setViewportSize({ width: 1320, height: HEIGHT });
  await page.setViewportSize({ width: 1280, height: HEIGHT });
  expect(resizes() - sent).toBe(0);
  expect(await grids()).toEqual(before);

  await page.clock.resume();
  await agree();
  await expect.poll(() => resizes() - sent, { timeout: 10_000 }).toBe(2);
  const after = await grids();
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  expect(resizes() - sent).toBe(2);
});

test("a window that stops resizing while the divider is still held settles nothing until the divider is let go", async ({
  page,
}) => {
  const { at, agree, grids, resizes, before, sent } = await openSplit(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 60, at.y);
  await page.setViewportSize({ width: 1400, height: HEIGHT });
  await page.setViewportSize({ width: 1360, height: HEIGHT });
  // The window stops: its settle, and the frames after it, run while the divider is still held.
  await page.clock.runFor(1_000);
  await page.mouse.move(at.x - 120, at.y);
  await page.clock.runFor(1_000);
  expect(resizes() - sent).toBe(0);
  expect(await grids()).toEqual(before);

  await page.mouse.up();
  await page.clock.resume();
  await agree();
  await expect.poll(() => resizes() - sent, { timeout: 10_000 }).toBe(2);
  expect(resizes() - sent).toBe(2);
});
