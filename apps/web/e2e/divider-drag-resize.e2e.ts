import type { Locator, Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startShell } from "./agents.ts";
import { gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

/** How many RESIZE frames the page has sent: a frame's kind is its fifth byte. */
const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

interface Split {
  readonly left: Locator;
  readonly right: Locator;
  readonly addresses: readonly [string, string];
  /** The divider's middle, where a drag starts. */
  readonly at: { readonly x: number; readonly y: number };
}

async function openSplit(page: Page): Promise<Split> {
  const addresses = [startShell("host", "drag-left"), startShell("host", "drag-right")] as const;
  shells.push(...addresses);
  seedLayout([
    {
      id: "tb-drag",
      root: [
        // Uneven, so the panes' boxes are fractional pixels, as most real splits are.
        { pane: "p-l", terminal: addresses[0], weight: 0.6 },
        { pane: "p-r", terminal: addresses[1], weight: 0.4 },
      ],
    },
  ]);
  await page.goto("/");
  const [left, right] = addresses.map((address) => page.locator(`[data-terminal="${address}"]`));
  if (left === undefined || right === undefined) throw new Error("no terminals");
  // Both views have attached and given the core their size before anything is counted.
  for (const [address, terminal] of [
    [addresses[0], left],
    [addresses[1], right],
  ] as const)
    await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
  const line = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
  if (line === null) throw new Error("no divider");
  return { left, right, addresses, at: { x: line.x + line.width / 2, y: line.y + line.height / 2 } };
}

/** Moves the held pointer through these offsets from the divider, each in a frame of its own, as a person's drag does. */
async function dragThrough(page: Page, at: Split["at"], offsets: readonly number[]): Promise<void> {
  for (const dx of offsets) {
    await page.mouse.move(at.x + dx, at.y);
    await nextFrames(page);
  }
}

test("a divider drag holds both terminals' grids and the host's size, and sends each one size once it ends (U5)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const { left, right, addresses, at } = await openSplit(page);
  const before = [await gridSize(left), await gridSize(right)];
  const sent = resizesIn(link.sentFrames());

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [-40, -80, -120, -160, -200, -240]);
  // The panes follow the pointer, but neither grid reflows and the host hears nothing until the drag ends.
  expect([await gridSize(left), await gridSize(right)]).toEqual(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);

  await page.mouse.up();
  for (const [index, terminal] of [left, right].entries())
    await expect.poll(() => sizesAgree(addresses[index] ?? "", terminal), { timeout: 15_000 }).toBe("agree");
  const after = [await gridSize(left), await gridSize(right)];
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  // One size each, the final one: nothing more follows once the layout write lands.
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(2);
});

test("Escape ends a divider drag where it began, with no resize sent and the grids as they were (U5)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const { left, right, at } = await openSplit(page);
  const before = [await gridSize(left), await gridSize(right)];
  const width = (await left.boundingBox())?.width ?? 0;
  const sent = resizesIn(link.sentFrames());

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [60, 120, 180]);
  await page.keyboard.press("Escape");
  await expect.poll(async () => Math.round((await left.boundingBox())?.width ?? 0)).toBe(Math.round(width));
  await page.mouse.up();
  await nextFrames(page);
  await nextFrames(page);
  expect([await gridSize(left), await gridSize(right)]).toEqual(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
});
