import type { Page } from "@playwright/test";
import { hcOn } from "./machine-switch.ts";
import { getCoreDoc, updateCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

// The app's quiet window (RECENT_INPUT_MS): a person who typed or clicked within it is offered the pane, not moved.
const QUIET_MS = 3000;

type Block = { readonly id: string; readonly terminal: string };

const blocks = (node: unknown): Block[] => {
  if (typeof node !== "object" || node === null) return [];
  const content = "content" in node ? node.content : undefined;
  const terminal =
    typeof content === "object" && content !== null && "terminal" in content ? content.terminal : undefined;
  const own =
    "id" in node && typeof node.id === "string" && typeof terminal === "string" ? [{ id: node.id, terminal }] : [];
  const children = "children" in node && Array.isArray(node.children) ? node.children : [];
  return [...own, ...children.flatMap(blocks)];
};

/** The tabs of the e2e core's window as another client reads them: each tab's id and its terminal blocks. */
function tabsOfCore(): readonly { readonly id: string; readonly blocks: readonly Block[] }[] {
  const doc = getCoreDoc("herdr-app");
  const spaces =
    typeof doc === "object" && doc !== null && "spaces" in doc && Array.isArray(doc.spaces) ? doc.spaces : [];
  return spaces.flatMap((space: unknown) => {
    const tabs =
      typeof space === "object" && space !== null && "tabs" in space && Array.isArray(space.tabs) ? space.tabs : [];
    return tabs.flatMap((tab: unknown) =>
      typeof tab === "object" && tab !== null && "id" in tab && typeof tab.id === "string" && "root" in tab
        ? [{ id: tab.id, blocks: blocks(tab.root) }]
        : [],
    );
  });
}

/** What dt.workspace.focus writes: a request newer than any before it. */
function askFocus(tab: string, pane: string): void {
  updateCoreDoc("doriterm.ui", (doc) => ({
    ...(typeof doc === "object" && doc !== null ? doc : {}),
    focus: { pane: `local/${tab}/${pane}`, at: Date.now() },
  }));
}

async function twoTabs(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const first = await openNewTerminal(page);
  const firstAddress = await first.getAttribute("data-terminal");
  await openNewTerminal(page);
  await expect
    .poll(() => tabsOfCore().find((tab) => tab.blocks.some((b) => b.terminal === firstAddress)))
    .toBeDefined();
  const target = tabsOfCore().find((tab) => tab.blocks.some((b) => b.terminal === firstAddress));
  const block = target?.blocks.find((b) => b.terminal === firstAddress);
  if (target === undefined || block === undefined || firstAddress === null)
    throw new Error("the first tab is not in the document");
  const focusedFirst = page.locator(`[data-focused="true"] [data-terminal="${firstAddress}"]`);
  await expect(focusedFirst).toHaveCount(0);
  return { tab: target.id, pane: block.id, firstAddress, focusedFirst };
}

test("an agent's focus request moves an idle device to its pane (doriterm-ultimate#82)", async ({ page }) => {
  const { tab, pane, focusedFirst } = await twoTabs(page);
  // The quiet window is the behaviour under test: nobody has typed or clicked for longer than it.
  await page.waitForTimeout(QUIET_MS + 300);
  askFocus(tab, pane);
  await expect(focusedFirst).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-slot="agent-focus"]')).toHaveCount(0);
});

test("while the person types, the request is offered with Go instead of moving them (doriterm-ultimate#82)", async ({
  page,
}) => {
  const { tab, pane, focusedFirst } = await twoTabs(page);
  await page.keyboard.type("echo busy");
  askFocus(tab, pane);
  const offer = page.locator('[data-slot="agent-focus"]');
  await expect(offer).toContainText("An agent opened", { timeout: 15_000 });
  // The offer floats over a terminal: a see-through card puts the terminal's text over its title.
  const cardAlpha = await offer.getByRole("status").evaluate((card) => {
    const probe = document.createElement("canvas").getContext("2d");
    if (probe === null) throw new Error("no 2d context to read the card's colour");
    probe.fillStyle = getComputedStyle(card).backgroundColor;
    probe.fillRect(0, 0, 1, 1);
    return probe.getImageData(0, 0, 1, 1).data[3];
  });
  expect(cardAlpha).toBe(255);
  await expect(focusedFirst).toHaveCount(0);
  await offer.getByRole("button", { name: "Go" }).click();
  await expect(focusedFirst).toHaveCount(1);
  await expect(offer).toHaveCount(0);
});

test("an offered focus request disappears when its pane closes elsewhere", async ({ page }) => {
  const { tab, pane, firstAddress } = await twoTabs(page);
  await page.keyboard.type("echo busy");
  askFocus(tab, pane);
  const offer = page.locator('[data-slot="agent-focus"]');
  await expect(offer.getByRole("button", { name: "Go" })).toBeVisible({ timeout: 15_000 });
  hcOn("host", ["kill", firstAddress]);
  await expect.poll(() => tabsOfCore().some((entry) => entry.id === tab), { timeout: 15_000 }).toBe(false);
  await expect(offer).toHaveCount(0);
});
