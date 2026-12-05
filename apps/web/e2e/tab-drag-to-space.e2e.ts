import type { Locator, Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { getCoreDoc } from "./core-doc.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { clearLayouts, LAYOUT_DOC, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow } from "./machine-switch.ts";

test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });

const shells: { core: "host" | "machine"; address: string }[] = [];
const shell = (core: "host" | "machine", name: string): string => {
  const address = startShell(core, `space-${name}`);
  shells.push({ core, address });
  return address;
};
test.afterEach(() => {
  clearLayouts();
  for (const { core, address } of shells.splice(0)) hcOn(core, ["kill", address]);
});

/** alpha (a1, a2) and beta (b1) on this machine; remote (r1) on the added machine. */
async function openSpaces(page: Page): Promise<void> {
  seedSpaces([
    {
      id: "sa",
      name: "alpha",
      folder: "/tmp",
      tabs: [
        { id: "a1", name: "a1", terminal: shell("host", "a1") },
        { id: "a2", name: "a2", terminal: shell("host", "a2") },
      ],
    },
    { id: "sb", name: "beta", folder: "/tmp", tabs: [{ id: "b1", name: "b1", terminal: shell("host", "b1") }] },
  ]);
  seedSpaces(
    [{ id: "sr", name: "remote", folder: "/tmp", tabs: [{ id: "r1", name: "r1", terminal: shell("machine", "r1") }] }],
    MACHINE_NAME,
  );
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  await row(page, "alpha").getByRole("button").first().click();
  await expect(tabNamed(page, "a1")).toBeVisible({ timeout: 15_000 });
}

const row = (page: Page, name: string): Locator => page.locator(`[data-space-name="${name}"]`);
const tabNamed = (page: Page, name: string): Locator => page.locator("[data-tab-id]").filter({ hasText: name });
const strip = (page: Page) =>
  page.locator("[data-tab-id]").evaluateAll((tabs) => tabs.map((tab) => tab.textContent?.trim() ?? ""));
const inView = (page: Page, name: string) => tabNamed(page, name).getByRole("tab");

/** Presses a tab and carries it, in small steps, onto the middle of a space row in the sidebar. */
async function carryTo(page: Page, tab: string, space: string): Promise<void> {
  const [from, to] = await Promise.all([laidOutBox(tabNamed(page, tab)), laidOutBox(row(page, space))]);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + 120, { steps: 8 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
}

const spaceTabs = (name: string): string[] => {
  const doc = getCoreDoc(LAYOUT_DOC) as { spaces?: { name: string; tabs: { id: string }[] }[] } | null;
  return doc?.spaces?.find((space) => space.name === name)?.tabs.map((tab) => tab.id) ?? [];
};

test("a tab dragged onto another space shows a hollow slot where it lands, lands there, and leaves focus alone", async ({
  page,
}) => {
  await openSpaces(page);
  await expect(inView(page, "a1")).toHaveAttribute("aria-selected", "true");

  await carryTo(page, "a2", "beta");
  const slot = row(page, "beta").locator("[data-space-drop-slot]");
  await expect(slot).toHaveText("Move here as tab 2");
  const slotIndex = Number(await slot.getAttribute("data-slot-index"));
  // A space on another machine is dimmed while the tab is dragged, and this machine's spaces are not.
  await expect(row(page, "remote")).toHaveAttribute("data-space-drop", "refused");
  await expect(row(page, "alpha")).not.toHaveAttribute("data-space-drop", "refused");
  await page.mouse.up();

  await expect(page.getByText("Moved to beta")).toBeVisible();
  await expect(slot).toHaveCount(0);
  await expect.poll(() => spaceTabs("beta")).toEqual(["b1", "a2"]);
  // a2 was not the tab in view: alpha stays in view on a1.
  await expect(inView(page, "a1")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => strip(page)).toEqual(["a1"]);
  // The slot's place is the tab's place in beta.
  await row(page, "beta").getByRole("button").first().click();
  await expect.poll(() => strip(page)).toEqual(["b1", "a2"]);
  expect((await strip(page)).indexOf("a2")).toBe(slotIndex);
});

test("the tab in view dragged onto another space takes focus with it", async ({ page }) => {
  await openSpaces(page);
  await carryTo(page, "a1", "beta");
  await expect(row(page, "beta").locator("[data-space-drop-slot]")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByText("Moved to beta")).toBeVisible();
  await expect.poll(() => strip(page)).toEqual(["b1", "a1"]);
  await expect(inView(page, "a1")).toHaveAttribute("aria-selected", "true");
  expect(spaceTabs("alpha")).toEqual(["a2"]);
});

test("a space on another machine refuses the tab: dimmed with no slot or wash, a not-allowed cursor, one reason over it, and a drop says why", async ({
  page,
}) => {
  await openSpaces(page);
  await carryTo(page, "a1", "remote");
  const remote = row(page, "remote");
  await expect(remote).toHaveAttribute("data-space-drop", "refused");
  // Exactly one reason line on the page, and it lies over the refusing space.
  const reason = page.locator("[data-space-drop-refused]");
  await expect(reason).toHaveCount(1);
  await expect(reason).toHaveText(`Can't move here: on ${MACHINE_NAME}`);
  const [line, box] = await Promise.all([laidOutBox(reason), laidOutBox(remote)]);
  expect(line.y).toBeGreaterThanOrEqual(box.y);
  expect(line.y + line.height).toBeLessThanOrEqual(box.y + box.height);
  // Nothing on it reads as a target: no slot anywhere, the row dimmed, no wash on any of its parts.
  await expect(page.locator("[data-space-drop-slot]")).toHaveCount(0);
  const dim = remote.locator("[data-space-dim]");
  expect(Number(await dim.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);
  const washes = await dim.evaluate((el) =>
    [el, ...el.querySelectorAll("*")]
      .map((each) => getComputedStyle(each).backgroundColor)
      .filter((bg) => !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(bg)),
  );
  expect(washes).toEqual([]);
  const middle = await laidOutBox(remote);
  const cursor = await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el === null ? null : getComputedStyle(el).cursor;
    },
    [middle.x + middle.width / 2, middle.y + middle.height / 2] as const,
  );
  expect(cursor).toBe("not-allowed");
  await page.mouse.up();
  await expect(page.getByText(/^Can't move to remote/)).toBeVisible();
  expect(spaceTabs("alpha")).toEqual(["a1", "a2"]);
  await expect(inView(page, "a1")).toHaveAttribute("aria-selected", "true");
  await expect(remote).not.toHaveAttribute("data-space-drop");
  await expect(reason).toHaveCount(0);
});
