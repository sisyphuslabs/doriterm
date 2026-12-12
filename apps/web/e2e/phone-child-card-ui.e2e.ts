// Visual hierarchy and tree-connector contract for phone sub-agent (child) cards (#3371).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";
import { showAges } from "./sidebar-measure.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const SHOTS_DIR = process.env["QA_SHOTS_DIR"];
const PHASE = process.env["QA_PHASE"] ?? "after";

async function maybeShot(page: Page, name: string, clip: { x: number; y: number; width: number; height: number }) {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, `${name}-${PHASE}.png`), clip });
}

for (const theme of ["night", "day"] as const) {
  test(`phone child cards (${theme}): subordinate scale, curved stem under parent icon, no full-width divider between parent and child (#3371)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    await page.addInitScript((chosen) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
    }, theme);

    const run = Date.now().toString(36).slice(-3);
    const parentName = `lead-session-2026${run}`;
    const childOne = `worker-alpha-2026${run}`;
    const childTwo = `worker-beta-2026${run}`;
    const grandChild = `helper-leaf-2026${run}`;
    const siblingName = `peer-session-2026${run}`;
    const space = "workspace-main";

    const p = startAgent("host", parentName, "idle", space);
    const c1 = startAgent("host", childOne, `working:msg=${btoa("Running integration checks")}`, space, p);
    const c2 = startAgent("host", childTwo, "idle", space, p);
    const gc = startAgent("host", grandChild, "done", space, c2);
    const s = startAgent("host", siblingName, `idle:msg=${btoa("1 monitor live")}`, space);

    try {
      await showAges(page);
      await page.goto("/");
      await expect(page.getByRole("button", { name: new RegExp(`\\b${parentName}\\b`) }).first()).toBeVisible({
        timeout: 20_000,
      });

      const pin = async (name: string) => {
        await page.getByRole("button", { name: `More for ${name}` }).tap();
        await page.getByRole("menuitem", { name: "Pin to top" }).tap();
      };
      await pin(parentName);
      await pin(siblingName);

      const pinned = page.getByRole("region", { name: "Pinned", exact: true });
      const parentCard = pinned.locator("[data-agent-card]").filter({ hasText: parentName }).first();
      const childOneCard = pinned.locator("[data-agent-card]").filter({ hasText: childOne }).first();
      const childTwoCard = pinned.locator("[data-agent-card]").filter({ hasText: childTwo }).first();
      const grandCard = pinned.locator("[data-agent-card]").filter({ hasText: grandChild }).first();
      const siblingCard = pinned.locator("[data-agent-card]").filter({ hasText: siblingName }).first();
      await expect(grandCard).toBeVisible({ timeout: 15_000 });
      await expect(siblingCard).toBeVisible({ timeout: 15_000 });

      const pinnedBox = await laidOutBox(pinned);
      await maybeShot(page, `child-ui-multi-390-${theme}`, {
        x: 0,
        y: Math.max(0, Math.floor(pinnedBox.y) - 8),
        width: 390,
        height: Math.min(844 - Math.max(0, Math.floor(pinnedBox.y) - 8), Math.ceil(pinnedBox.height) + 24),
      });

      // 1. Child rows carry data-agent-child; root rows do not.
      await expect(parentCard).not.toHaveAttribute("data-agent-child", "true");
      await expect(siblingCard).not.toHaveAttribute("data-agent-child", "true");
      await expect(childOneCard).toHaveAttribute("data-agent-child", "true");
      await expect(childTwoCard).toHaveAttribute("data-agent-child", "true");
      await expect(grandCard).toHaveAttribute("data-agent-child", "true");

      // 2. No full-width border-top separates parent->child or child->child; consecutive children use an inset body divider; top-level sibling keeps its full-width border-top.
      const borders = await Promise.all([
        childOneCard.locator("..").evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopWidth)),
        childTwoCard.locator("..").evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopWidth)),
        childTwoCard
          .locator("[data-card-body]")
          .evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopWidth)),
        siblingCard.locator("..").evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopWidth)),
      ]);
      expect(borders[0], "first child wrapper has no full-width top border cutting across the tree stem").toBe(0);
      expect(borders[1], "second child wrapper has no full-width top border cutting across the tree stem").toBe(0);
      expect(borders[2], "consecutive child body keeps subtle inset top divider").toBeGreaterThanOrEqual(0.5);
      expect(borders[3], "next top-level sibling keeps its full-width top border").toBeGreaterThanOrEqual(0.5);

      // 3. Subordinate visual scale: child tile & title font are smaller than parent while row stays >= 44 px tall.
      const [parentTile, childTile, childBox, fontSizes] = await Promise.all([
        laidOutBox(parentCard.locator("[data-card-tile]")),
        laidOutBox(childOneCard.locator("[data-card-tile]")),
        laidOutBox(childOneCard),
        Promise.all([
          parentCard.locator("[data-card-name]").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
          childOneCard.locator("[data-card-name]").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
        ]),
      ]);
      expect(childTile.width, "child icon tile is smaller than parent").toBeLessThan(parentTile.width);
      expect(fontSizes[1], "child title font size is smaller than parent").toBeLessThan(fontSizes[0]);
      expect(childBox.height, "child row keeps 44 px minimum touch target").toBeGreaterThanOrEqual(44);

      // 4. Curved SVG connector stem aligns under the center of the parent icon tile (within 2 px).
      const parentCenterX = parentTile.x + parentTile.width / 2;
      const stemCenterX = await childOneCard
        .locator("[data-tree-guides] [data-tree-stem]")
        .first()
        .evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.x + rect.width / 2;
        });
      expect(Math.abs(stemCenterX - parentCenterX), "level-1 stem aligns under parent tile center").toBeLessThanOrEqual(
        2,
      );
      const childTwoTile = await laidOutBox(childTwoCard.locator("[data-card-tile]"));
      const childTwoCenterX = childTwoTile.x + childTwoTile.width / 2;
      const grandStemCenterX = await grandCard
        .locator("[data-tree-guides] [data-tree-stem]")
        .last()
        .evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.x + rect.width / 2;
        });
      expect(
        Math.abs(grandStemCenterX - childTwoCenterX),
        "level-2 stem aligns under level-1 child tile center",
      ).toBeLessThanOrEqual(2);
      await expect(childOneCard.locator("[data-tree-guides] svg")).toHaveCount(1);
    } finally {
      endAgent("host", gc);
      endAgent("host", c2);
      endAgent("host", c1);
      endAgent("host", p);
      endAgent("host", s);
    }
  });
}
