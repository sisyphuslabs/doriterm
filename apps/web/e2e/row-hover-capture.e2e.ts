// Frames of the row-hover audit's sweep for review (#3459 U4): the pointer crossing the boundary between two Settings nav
// rows and between two tabs, then a press, cropped and scaled so a 0.5 px step shows. CAPTURE=1 runs it.
import type { Locator, Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ serviceWorkers: "block", deviceScaleFactor: 4 });

/** Draws the pointer, which a headless page does not: a 1 px cross at the exact sample point. */
const showPointer = (page: Page) =>
  page.evaluate(() => {
    const dot = document.createElement("div");
    dot.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;" +
      "background:linear-gradient(#f0f,#f0f) center/1px 100% no-repeat,linear-gradient(#f0f,#f0f) center/100% 1px no-repeat";
    document.body.append(dot);
    document.addEventListener("mousemove", (event) => {
      dot.style.left = `${event.clientX}px`;
      dot.style.top = `${event.clientY}px`;
    });
  });

/** Moves the pointer, lets the page draw the hover it caused, and saves the cropped frame. */
async function shoot(page: Page, x: number, y: number, path: string, clip: Clip): Promise<void> {
  await page.mouse.move(x, y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: test.info().outputPath(path), clip });
}

type Clip = { x: number; y: number; width: number; height: number };

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`${locator} has no box`);
  return box;
}

/** Steps the pointer down from `from` to `to` (x fixed) in 0.5 px, one cropped frame per step, then presses at `to`. */
async function sweepFrames(page: Page, name: string, clip: Clip, x: number, from: number, to: number) {
  let frame = 0;
  for (let y = from; y <= to; y += 0.5) {
    // oxlint-disable-next-line no-await-in-loop -- one pointer: each frame shows the move before it
    await shoot(page, x, y, `${name}-${String(frame++).padStart(3, "0")}.png`, clip);
  }
  await page.mouse.down();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  await page.screenshot({ path: test.info().outputPath(`${name}-${String(frame++).padStart(3, "0")}.png`), clip });
  await page.keyboard.press("Escape");
}

test("capture: the pointer crossing two Settings nav rows, and a press", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Settings" }).click();
  const sections = page.locator("[data-slot=settings-sections]");
  await expect(sections).toBeVisible();
  await showPointer(page);
  // Two rows of one group, 1 px apart: the boundary #3474's band sat on.
  const boxes = await Promise.all((await sections.locator("button").all()).map(boxOf));
  const at = boxes.findIndex((box, i) => i > 0 && (boxes[i + 1]?.y ?? Infinity) - (box.y + box.height) < 4);
  const upper = boxes[at];
  const lower = boxes[at + 1];
  if (upper === undefined || lower === undefined) throw new Error("no two adjacent Settings rows");
  const bottom = upper.y + upper.height;
  const clip = {
    x: upper.x - 8,
    y: upper.y - 8,
    width: upper.width + 16,
    height: lower.y + lower.height - upper.y + 16,
  };
  await sweepFrames(
    page,
    "settings-nav",
    clip,
    upper.x + upper.width / 2,
    bottom - 6,
    Math.min(bottom + 6, lower.y + 8),
  );
});

test("capture: a selected sidebar row with the pointer away, then on it", async ({ page }) => {
  const shell = startIdleShell("host", "u4-capture", "u4-capture");
  try {
    await page.goto("/");
    const row = agentRow(page.getByRole("complementary", { name: "Workspace" }), "u4-capture", false);
    await row.click({ timeout: 20_000 });
    await expect(row).toHaveAttribute("aria-current", "true");
    await showPointer(page);
    const box = await boxOf(row);
    const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
    const y = box.y + box.height / 2;
    await shoot(page, box.x + box.width + 40, y, "selected-row-000.png", clip);
    await shoot(page, box.x + box.width / 3, y, "selected-row-001.png", clip);
  } finally {
    endAgent("host", shell);
  }
});

test("capture: the pointer stepping onto a tab's Close button", async ({ page }) => {
  await page.goto("/");
  await openNewTerminal(page);
  await showPointer(page);
  const close = page.locator("[data-tab-close]").first();
  const box = await boxOf(close);
  const clip = { x: box.x - 14, y: box.y - 8, width: box.width + 28, height: box.height + 16 };
  const y = box.y + box.height / 2;
  let frame = 0;
  for (let x = box.x + box.width + 7; x >= box.x + box.width - 2; x -= 0.5) {
    // oxlint-disable-next-line no-await-in-loop -- one pointer: each frame shows the move before it
    await shoot(page, x, y, `tab-close-${String(frame++).padStart(3, "0")}.png`, clip);
  }
});

test("capture: the pointer crossing the gap between two tabs, and a press", async ({ page }) => {
  await page.goto("/");
  await openNewTerminal(page);
  await openNewTerminal(page);
  await showPointer(page);
  const strip = page.getByRole("tablist", { name: "Tabs" });
  const left = await boxOf(strip.locator("[data-tab-id]").first());
  const clip = { x: left.x - 4, y: left.y - 4, width: left.width * 2 + 16, height: left.height + 8 };
  let frame = 0;
  for (let x = left.x + left.width - 6; x <= left.x + left.width + 9; x += 0.5) {
    // oxlint-disable-next-line no-await-in-loop -- as above
    await shoot(page, x, left.y + left.height / 2, `tabs-${String(frame++).padStart(3, "0")}.png`, clip);
  }
});
