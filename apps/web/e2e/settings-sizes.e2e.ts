import type { Page } from "@playwright/test";
import { endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";

// Settings keeps one size at every width (#3001): the search field and the rows under it share their edges, the dialog
// fills the height it is given, the search's placeholder is drawn whole, and the icon rail never cuts an item in half.
test.use({ serviceWorkers: "block" });

const VIEWPORTS = [
  { label: "390", width: 390, height: 844, touch: true },
  { label: "750", width: 750, height: 1334, touch: true },
  { label: "820", width: 820, height: 1180, touch: true },
  { label: "1440", width: 1440, height: 900, touch: false },
  { label: "320", width: 320, height: 640, touch: true },
  { label: "844x390", width: 844, height: 390, touch: true },
  { label: "280x653", width: 280, height: 653, touch: true },
] as const;

interface Edges {
  readonly left: number;
  readonly right: number;
}

interface Sizes {
  /** The search field's box. */
  readonly search: Edges;
  /** What sits under the search in its column: the phone's section cards, or the navigation's entries. */
  readonly rows: readonly Edges[];
  /** The dialog's gaps to the top and bottom of the viewport; absent where Settings is the full-screen sheet. */
  readonly dialog: { readonly above: number; readonly below: number; readonly viewport: number } | null;
}

const measure = (page: Page): Promise<Sizes> =>
  page.evaluate(() => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- page.evaluate sends this function as source, so its helpers live inside it
    const shown = (el: Element): boolean => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1;
    };
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- as above
    const edges = (el: Element): { left: number; right: number } => {
      const box = el.getBoundingClientRect();
      return { left: box.left, right: box.right };
    };
    const input = [...document.querySelectorAll<HTMLInputElement>('input[type="search"]')].find(shown);
    const field = input?.parentElement;
    if (input === undefined || field === null || field === undefined) throw new Error("no search field is drawn");
    const list = [...document.querySelectorAll("[data-settings-list] [data-settings-card]")].filter(shown);
    const nav = [
      ...document.querySelectorAll(
        'nav[aria-label="Settings"] button[aria-current], nav[aria-label="Settings"] [role="group"] button',
      ),
    ].filter(shown);
    const panel = document.querySelector("[data-settings-dialog]")?.getBoundingClientRect();
    return {
      search: edges(field),
      rows: (list.length > 0 ? list : nav).map(edges),
      dialog:
        panel === undefined
          ? null
          : { above: panel.top, below: window.innerHeight - panel.bottom, viewport: window.innerHeight },
    };
  });

for (const { label, width, height, touch } of VIEWPORTS) {
  test.describe(`settings at ${label}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test("the search and the rows under it share their edges, and its placeholder is whole", async ({ page }) => {
      await page.goto("/settings");
      await expect(page.getByRole("heading", { name: "Settings", level: 1 }).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const sizes = await measure(page);

      expect(sizes.rows.length, "rows are drawn under the search").toBeGreaterThan(0);
      for (const row of sizes.rows) {
        expect.soft(Math.abs(row.left - sizes.search.left), "left edge").toBeLessThanOrEqual(1);
        expect.soft(Math.abs(row.right - sizes.search.right), "right edge").toBeLessThanOrEqual(1);
      }
      if (sizes.dialog !== null) {
        expect.soft(Math.abs(sizes.dialog.above - sizes.dialog.below), "top and bottom insets").toBeLessThanOrEqual(1);
        expect.soft(sizes.dialog.above, "inset").toBeLessThanOrEqual(sizes.dialog.viewport * 0.08);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect.soft(overflow, "the page's sideways overflow").toBeLessThanOrEqual(0);

      // A field reports no overflow for its placeholder, so the same words are typed into it: what scrolls as a value
      // is clipped as a placeholder.
      const search = page.getByRole("searchbox", { name: "Search settings" });
      await search.fill((await search.getAttribute("placeholder")) ?? "");
      const clipped = await search.evaluate((input) => input.scrollWidth - input.clientWidth);
      expect.soft(clipped, "px of the placeholder the field cuts off").toBeLessThanOrEqual(0);
    });
  });
}

test.describe("the icon rail in landscape", () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test("no item is cut at the edge of its list", async ({ page }) => {
    const started = ["one", "two", "three", "four", "five", "six", "seven"].map((name) =>
      startIdleShell("host", `rail-${name}`),
    );
    try {
      await page.goto("/");
      const rail = page.locator("aside[data-rail]");
      await expect(rail).toBeVisible();
      await expect(
        rail.locator('[data-sidebar-pane="agents"]').getByRole("button", { name: /rail-seven/ }),
      ).toBeAttached({ timeout: 15_000 });
      const cutRows = (): Promise<string[]> =>
        rail.evaluate((aside) =>
          [...aside.querySelectorAll("[data-sidebar-pane]")].flatMap((pane) => {
            const view = pane.querySelector("[data-slot]")?.getBoundingClientRect();
            if (view === undefined) return [`${pane.getAttribute("data-sidebar-pane")}: no list`];
            return [...pane.querySelectorAll("button, a")].flatMap((item) => {
              const box = item.getBoundingClientRect();
              if (box.height < 1) return [];
              const inside = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
              return inside > 1 && inside < box.height - 1
                ? [
                    `${item.getAttribute("aria-label") ?? item.textContent}: ${Math.round(inside)} of ${Math.round(box.height)} px`,
                  ]
                : [];
            });
          }),
        );
      expect(await cutRows(), "at the top of the lists").toEqual([]);
      const agents = rail.locator("[data-slot=agents-list]");
      await agents.evaluate((list) => list.scrollTo({ top: list.scrollHeight }));
      await expect.poll(() => agents.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
      expect(await cutRows(), "scrolled to the end").toEqual([]);
    } finally {
      for (const address of started) endAgent("host", address);
    }
  });

  // The rail hides each list's heading, so a list with few or no rows was a 0 px region: Agents read as hidden.
  test("each list is a region as tall as its pane, however few rows it holds", async ({ page }) => {
    await page.goto("/");
    const rail = page.locator("aside[data-rail]");
    await expect(rail).toBeVisible();
    await expect(rail.getByRole("region", { name: "Agents", exact: true })).toBeVisible({ timeout: 15_000 });
    const short = await rail.evaluate((aside) =>
      [...aside.querySelectorAll("[data-sidebar-pane]")].flatMap((pane) => {
        const list = pane.querySelector("[data-slot]");
        const region = list?.querySelector(":scope > * > section");
        const name = pane.getAttribute("data-sidebar-pane");
        if (list === null || list === undefined || region === null || region === undefined)
          return [`${name}: no region`];
        const tall = region.getBoundingClientRect().height;
        return list.clientHeight > 0 && tall >= list.clientHeight - 2
          ? []
          : [`${name}: ${tall} of ${list.clientHeight} px`];
      }),
    );
    expect(short).toEqual([]);
  });
});
