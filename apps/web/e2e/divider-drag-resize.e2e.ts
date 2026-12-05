import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** Waits until each terminal's grid is the pty size its core holds. */
const agree = (addresses: readonly string[], terminals: readonly Locator[]): Promise<unknown> =>
  Promise.all(
    terminals.map((terminal, index) =>
      expect.poll(() => sizesAgree(addresses[index] ?? "", terminal), { timeout: 15_000 }).toBe("agree"),
    ),
  );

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
  await agree(addresses, [left, right]);
  const line = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
  if (line === null) throw new Error("no divider");
  return { left, right, addresses, at: { x: line.x + line.width / 2, y: line.y + line.height / 2 } };
}

/** Moves the held pointer through these offsets from the divider, each in a frame of its own, as a person's drag does. */
async function dragThrough(page: Page, at: Split["at"], offsets: readonly number[]): Promise<void> {
  for (const dx of offsets) {
    // oxlint-disable-next-line no-await-in-loop -- each move lands in a frame of its own
    await page.mouse.move(at.x + dx, at.y);
    // oxlint-disable-next-line no-await-in-loop -- as above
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
  await agree(addresses, [left, right]);
  const after = [await gridSize(left), await gridSize(right)];
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  // One size each, the final one: nothing more follows once the layout write lands.
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(2);

  // A keyboard step of the line is no drag: it still sizes each terminal at once, one size each.
  await page.locator('[role="separator"][data-container="tb-drag"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => resizesIn(link.sentFrames()) - sent, { timeout: 15_000 }).toBe(4);
  await agree(addresses, [left, right]);
});

test("Escape ends a divider drag where it began, with no resize sent and the grids as they were (U5)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const { left, right, at } = await openSplit(page);
  const before = [await gridSize(left), await gridSize(right)];
  const sent = resizesIn(link.sentFrames());
  // The line itself, not a terminal: a held terminal keeps its width whatever the line does.
  const lineAt = async (): Promise<number> => {
    const box = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
    return Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
  };
  const start = await lineAt();

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [60, 120, 180]);
  await expect.poll(lineAt).toBeGreaterThan(start + 150);
  await page.keyboard.press("Escape");
  await expect.poll(lineAt).toBe(start);
  await page.mouse.up();
  await nextFrames(page);
  await nextFrames(page);
  expect([await gridSize(left), await gridSize(right)]).toEqual(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
});

/**
 * A terminal whose program writes the pty's size to a file each time the pty takes one (from #3499): each size is one
 * SIGWINCH, and a trapped signal ends `wait` at once, so no size waits on a sleep. The sizes read as "rows cols".
 */
function sizeLogger(): { readonly address: string; readonly sizes: () => readonly string[] } {
  const log = join(realpathSync(mkdtempSync(join(tmpdir(), "divider-drag-pty-"))), "sizes");
  const script = `trap 'stty size >> ${log}' WINCH; stty size > ${log}; while :; do sleep 60 & wait $!; done`;
  const out = hcOn("host", ["run", "--bg", "--name", "drag-pty", "--label", "space=api", "--", "sh", "-c", script]);
  const answer: unknown = JSON.parse(out);
  if (typeof answer !== "object" || answer === null || !("address" in answer)) throw new Error(out);
  const address = String(answer.address);
  shells.push(address);
  const sizes = (): readonly string[] =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => /^\d+ \d+$/.test(line));
  return { address, sizes };
}

test("the program in a pane hears no size while the divider moves, and one size once it is let go (U5)", async ({
  page,
}) => {
  const logger = sizeLogger();
  const other = startShell("host", "drag-other");
  shells.push(other);
  seedLayout([
    {
      id: "tb-drag",
      root: [
        { pane: "p-l", terminal: logger.address, weight: 0.6 },
        { pane: "p-r", terminal: other, weight: 0.4 },
      ],
    },
  ]);
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${logger.address}"]`);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
  const before = logger.sizes();
  const line = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
  if (line === null) throw new Error("no divider");
  const at = { x: line.x + line.width / 2, y: line.y + line.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300, 320]);
  expect(logger.sizes()).toEqual(before);
  await page.mouse.up();
  await expect.poll(() => logger.sizes().length, { timeout: 15_000 }).toBe(before.length + 1);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
});
