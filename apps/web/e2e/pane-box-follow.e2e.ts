import type { Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

// The panes sit in their box by the tab's arrangement (split-panes.tsx). A box that changes size, as a sidebar drag
// changes it on every pointer step, takes them to their new places in the frame it changed: a frame behind it, the
// right pane overran the box by the step and came back on the next frame, so the panes wobbled through the drag.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

test("a sidebar drag takes the panes along with their box in every frame it moves the box", async ({ page }) => {
  const addresses = [startShell("host", "follow-left"), startShell("host", "follow-right")] as const;
  shells.push(...addresses);
  seedLayout([
    {
      id: "tb-follow",
      root: [
        { pane: "p-l", terminal: addresses[0], weight: 0.6 },
        { pane: "p-r", terminal: addresses[1], weight: 0.4 },
      ],
    },
  ]);
  await page.goto("/");
  await Promise.all(
    addresses.map((address) =>
      expect
        .poll(() => sizesAgree(address, page.locator(`[data-terminal="${address}"]`)), { timeout: 15_000 })
        .toBe("agree"),
    ),
  );
  // Each frame's layout once the app's own observer of the box has run in it: an observer made later on the same box
  // is called after it, in the same frame.
  await page.evaluate((address) => {
    const terminal = document.querySelector(`[data-terminal="${address}"]`);
    const panel = terminal?.closest('[role="tabpanel"]');
    const box = panel?.parentElement;
    const pane = [...(panel?.children ?? [])].find((child) => child.contains(terminal));
    if (box === null || box === undefined || pane === undefined) throw new Error("no pane in a box");
    const overruns: number[] = [];
    new ResizeObserver(() => {
      overruns.push(pane.getBoundingClientRect().right - box.getBoundingClientRect().right);
    }).observe(box);
    Reflect.set(window, "__overruns", overruns);
  }, addresses[1]);
  const edge = await page.getByRole("separator", { name: "Resize sidebar" }).boundingBox();
  if (edge === null) throw new Error("no sidebar edge");
  const at = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
  const steps = [12, 24, 36, 48, 60, 72, 84, 96];
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (const dx of steps) {
    // oxlint-disable-next-line no-await-in-loop -- each step lands in a frame of its own, as a person's drag does
    await page.mouse.move(at.x + dx, at.y);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await nextFrames(page);
  }
  await page.mouse.up();
  const overruns = await page.evaluate(() => (Reflect.get(window, "__overruns") as number[]).slice());
  expect(overruns.length, "frames that resized the box").toBeGreaterThanOrEqual(steps.length);
  expect(
    overruns.filter((px) => Math.abs(px) >= 1),
    "px the right pane overran its box by",
  ).toEqual([]);
});
