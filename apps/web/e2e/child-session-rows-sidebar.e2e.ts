// In the sidebar a parent's sub-agents hang from the parent's state glyph on one guide, indented past it, with no
// border of their own, and every row's age ends on one edge (product report, 2026-12-02).
import type { Locator } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { borders, centreX, scene, shot, THEMES, useTheme } from "./child-session-scene.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { showAges, visibleCharacters } from "./sidebar-measure.ts";

const SIZES = [
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

const glyph = (row: Locator) => laidOutBox(row.locator("[data-row-glyph]"));

/** A sub-agent hangs on the guide under its parent's glyph, its own glyph indented past it, with no edge of its own. */
async function expectHung(child: Locator, parent: Locator) {
  await expect(child.locator("[data-tree-guides]")).toHaveAttribute("data-depth", "1");
  const [parentGlyph, childGlyph, line, edges] = await Promise.all([
    glyph(parent),
    glyph(child),
    laidOutBox(child.locator("[data-tree-line]").first()),
    borders(child),
  ]);
  expect(Math.abs(centreX(line) - centreX(parentGlyph))).toBeLessThanOrEqual(1);
  expect(childGlyph.x).toBeGreaterThan(parentGlyph.x + parentGlyph.width);
  expect(edges).toEqual([]);
}

/** The name gives way last: while it is cut, what the agent said after it is down to its five-character floor. */
async function expectNameFirst(row: Locator) {
  const name = row.locator('[data-floor="name"]');
  const detail = row.locator('[data-floor="detail"]');
  const [nameTitle, detailTitle] = await Promise.all([name.getAttribute("title"), detail.getAttribute("title")]);
  const [nameShown, detailShown] = await Promise.all([
    visibleCharacters(name, nameTitle ?? ""),
    visibleCharacters(detail, detailTitle ?? ""),
  ]);
  if (nameShown.visible < nameShown.total) expect(detailShown.visible).toBeLessThanOrEqual(5);
}

for (const size of SIZES) {
  test.describe(`desktop ${size.width}`, () => {
    test.use({ viewport: size });
    for (const theme of THEMES) {
      test(`sub-agents hang from the parent's glyph in the sidebar (${theme})`, async ({ page }) => {
        const { names, addresses } = scene(Date.now().toString(36).slice(-5));
        try {
          await useTheme(page, theme);
          await showAges(page);
          await page.goto("/");
          // At 768 the sidebar opens as the icon rail, which draws no tree: open it to its rows.
          const expand = page.getByRole("button", { name: "Expand sidebar" });
          await expect(page.getByRole("region", { name: "Pinned", exact: true })).toBeAttached({ timeout: 20_000 });
          if (await expand.isVisible()) await expand.click();
          const pinned = page.getByRole("region", { name: "Pinned", exact: true });
          const row = (name: string) =>
            pinned
              .locator("button:not([aria-label])")
              .filter({ has: page.locator(`[data-floor="name"][title="${name}"]`) });
          const parent = row(names.parent);
          const working = row(names.working);
          const idle = row(names.idle);
          const plain = row(names.plain);
          const all = [parent, working, idle, plain];
          await expect(pinned.getByText(names.plain).first()).toBeVisible({ timeout: 20_000 });
          await shot(page, `${size.width}-${theme}`);
          await Promise.all(all.map((each) => expect(each).toBeVisible()));

          const [parentGlyph, thread] = await Promise.all([
            glyph(parent),
            laidOutBox(parent.locator("[data-row-thread]")),
          ]);
          expect(Math.abs(centreX(thread) - centreX(parentGlyph))).toBeLessThanOrEqual(1);
          await Promise.all([expectHung(working, parent), expectHung(idle, parent)]);
          await Promise.all(all.map(expectNameFirst));

          const ages = await Promise.all(all.map((each) => laidOutBox(each.locator("time"))));
          const rights = ages.map((box) => box.x + box.width);
          expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1);
        } finally {
          for (const address of addresses) endAgent("host", address);
        }
      });
    }
  });
}
