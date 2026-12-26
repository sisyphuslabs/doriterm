import type { Locator, Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout, type Tree } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

const line = (page: Page, container: string): Locator =>
  page.locator(`[role="separator"][data-container="${container}"]`);

async function centre(target: Locator): Promise<{ readonly x: number; readonly y: number }> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("no divider");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const row = (id: string, left: readonly [string, number], right: readonly [string, number]): Tree => ({
  id,
  axis: "row",
  weight: 0.5,
  children: [
    { pane: `${id}-l`, terminal: left[0], weight: left[1] },
    { pane: `${id}-r`, terminal: right[0], weight: right[1] },
  ],
});

/** A 2x2 grid whose two rows are split at different places. */
async function openGrid(page: Page): Promise<void> {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => startShell("host", `shares-${name}`));
  if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error("no shells");
  shells.push(a, b, c, d);
  seedLayout([
    {
      id: "tb-grid",
      root: [
        {
          id: "grid",
          axis: "column",
          children: [row("top", [a, 0.42], [b, 0.58]), row("low", [c, 0.6], [d, 0.4])],
        },
      ],
    },
  ]);
  await page.goto("/");
  await expect(line(page, "low")).toBeVisible();
}

test("a dragged divider shows both sides' shares and lands level with the line of the row above (#4703)", async ({
  page,
}) => {
  await openGrid(page);
  const shares = page.locator('[data-slot="pane-shares"]');
  const top = await centre(line(page, "top"));
  const low = await centre(line(page, "low"));
  await expect(shares).toHaveCount(0);

  await page.mouse.move(low.x, low.y);
  await page.mouse.down();
  await page.mouse.move(top.x + 40, low.y, { steps: 4 });
  await expect(shares).not.toHaveText("42%58%");
  await page.mouse.move(top.x + 4, low.y);
  await expect(shares).toHaveText("42%58%");
  await expect.poll(async () => Math.abs((await centre(line(page, "low"))).x - top.x)).toBeLessThan(0.5);

  // Alt moves it freely, off the stop it was on.
  await page.keyboard.down("Alt");
  await page.mouse.move(top.x + 5, low.y);
  await expect.poll(async () => (await centre(line(page, "low"))).x - top.x).toBeGreaterThan(3);
  await page.keyboard.up("Alt");

  await page.mouse.move(top.x + 4, low.y);
  await page.mouse.up();
  await expect(shares).toHaveCount(0);
  await expect(line(page, "low")).toHaveAttribute("aria-valuenow", "42");
  expect(Math.abs((await centre(line(page, "low"))).x - top.x)).toBeLessThan(0.5);
});

test("Escape takes the shares away and puts the divider back (#4703)", async ({ page }) => {
  await openGrid(page);
  const low = await centre(line(page, "low"));
  await page.mouse.move(low.x, low.y);
  await page.mouse.down();
  await page.mouse.move(low.x - 120, low.y, { steps: 3 });
  await expect(page.locator('[data-slot="pane-shares"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-slot="pane-shares"]')).toHaveCount(0);
  await expect.poll(async () => Math.round((await centre(line(page, "low"))).x)).toBe(Math.round(low.x));
  await page.mouse.up();
});
