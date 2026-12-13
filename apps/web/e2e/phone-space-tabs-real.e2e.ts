// #3704, mobile UX audit 2026-12-13: a space's views (Terminals, Files, Changes) are siblings of one screen on a segment
// under its title, over the lists' own bar, which stays. A switch never leaves the space, never moves the bar, never adds
// a history entry and never unmounts the view it leaves, so Back from any view goes where the person came from and coming
// back to a view finds it where it was.
import { devices, type Locator, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";

const COUNT = 24;
const SPACE = "tabspace";

function seed(): string[] {
  const root = mkdtempSync(join(tmpdir(), "phone-space-tabs-"));
  const addresses = Array.from({ length: COUNT }, (_, at) =>
    startAgent("host", `row${String(at + 1).padStart(2, "0")}`, "idle", SPACE),
  );
  seedSpaces([
    {
      id: "spc-tabs",
      name: SPACE,
      folder: mkdtempSync(join(root, "tabs-")),
      tabs: addresses.map((terminal, at) => ({ id: `tb-tabs-${at}`, name: "", terminal })),
    },
  ]);
  return addresses;
}

const bar = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const views = (page: Page) => page.getByRole("group", { name: `${SPACE} views` });
const tab = (page: Page, name: string) => views(page).getByRole("button", { name: new RegExp(`^${name}`) });
const spaceTabs = (page: Page) => page.locator('[data-slot="space-tabs"]');
const spacesHeading = (page: Page) => page.getByRole("heading", { level: 1, name: "Spaces", exact: true });

const box = async (locator: Locator) => {
  const at = await locator.boundingBox();
  expect(at, "the bar is laid out").not.toBeNull();
  return at;
};

const historyLength = (page: Page) => page.evaluate(() => history.length);

async function openSpace(page: Page): Promise<void> {
  await page.goto("/?v=spaces");
  const row = page.getByRole("button", { name: new RegExp(`^${SPACE}\\b`) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  await expect(spaceTabs(page).getByRole("button", { name: /row24/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(tab(page, "Terminals")).toHaveAttribute("aria-pressed", "true");
  // The space's own arrival slide has landed before anything is measured.
  await page.evaluate(() => Promise.all(document.getAnimations().map((each) => each.finished.catch(() => undefined))));
}

const PHONES = { "iPhone 14": devices["iPhone 14"], "Pixel 7": devices["Pixel 7"] };

for (const [phoneName, device] of Object.entries(PHONES)) {
  test.describe(`${phoneName} at 390x844`, () => {
    const { defaultBrowserType: _engine, ...metrics } = device;
    test.use({ ...metrics, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

    test("a view switch keeps the lists' bar, the screen and the Terminals scroll where they are", async ({ page }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        const list = spaceTabs(page);
        const room = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
        expect(room).toBeGreaterThan(300);
        const top = Math.round(room / 2);
        await list.evaluate((el, to) => el.scrollTo({ top: to, behavior: "instant" }), top);
        const barAt = await box(bar(page));
        const entries = await historyLength(page);
        const layers = await page.locator("[data-push-layer]").count();

        const switchInPlace = async (name: string): Promise<void> => {
          await tab(page, name).click();
          await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
          expect(await box(bar(page)), `the bar does not move on ${name}`).toEqual(barAt);
          expect(await page.locator("[data-push-layer]").count(), `no screen is pushed for ${name}`).toBe(layers);
        };
        for (const name of ["Files", "Changes", "Files", "Terminals"])
          // oxlint-disable-next-line no-await-in-loop -- one tap after the other, each measured before the next
          await switchInPlace(name);
        expect(await historyLength(page), "a view switch is never a history entry").toBe(entries);
        await expect.poll(() => list.evaluate((el) => el.scrollTop), "Terminals is where it was left").toBe(top);
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("Back from any view goes where the person came from (Spaces), never Agents; after many switches too", async ({
      page,
    }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        await tab(page, "Changes").click();
        await page.goBack();
        await expect(spacesHeading(page)).toBeVisible({ timeout: 20_000 });

        await page
          .getByRole("button", { name: new RegExp(`^${SPACE}\\b`) })
          .first()
          .click();
        // The space reopens on the view it was left on (Changes), not on Terminals.
        await expect(tab(page, "Changes")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
        for (const name of ["Files", "Changes", "Terminals", "Files"])
          // oxlint-disable-next-line no-await-in-loop -- the switches happen in this order, as a person taps them
          await tab(page, name).click();
        await expect(tab(page, "Files")).toHaveAttribute("aria-pressed", "true");
        await page.goBack();
        await expect(spacesHeading(page)).toBeVisible({ timeout: 20_000 });
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("an address saved with the old Devices view (dv=1) opens the space on Terminals", async ({ page }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        const space = new URL(page.url()).searchParams.get("s");
        expect(space).not.toBeNull();
        await page.goto(`/?v=spaces&s=${encodeURIComponent(space ?? "")}&dv=1`);
        await expect(tab(page, "Terminals")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
        await expect(page.locator("[data-slot=devices-hub]:visible")).toHaveCount(0);
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("the lists' bar stays on the bottom edge inside a space through rotation", async ({ page }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        await tab(page, "Files").click();
        const rotate = async (size: { readonly width: number; readonly height: number }): Promise<void> => {
          await page.setViewportSize(size);
          await expect
            .poll(async () => {
              const at = await box(bar(page));
              return Math.round((at?.y ?? 0) + (at?.height ?? 0));
            })
            .toBe(size.height);
          await expect(tab(page, "Files")).toHaveAttribute("aria-pressed", "true");
        };
        await rotate({ width: 844, height: 390 });
        await rotate({ width: 390, height: 844 });
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("the lists' Devices tab is a tab root: no Back to Agents, no Close, and switching adds no entry", async ({
      page,
    }) => {
      const addresses = seed();
      try {
        await page.goto("/");
        const sections = page.getByRole("navigation", { name: "Sections" });
        await expect(sections).toBeVisible({ timeout: 20_000 });
        const entries = await historyLength(page);
        await sections.getByRole("button", { name: "Devices", exact: true }).click();
        await expect(page).toHaveURL(/v=devices/);
        await expect(page.getByRole("button", { name: "Back to Agents" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Close pane" })).toHaveCount(0);
        await sections.getByRole("button", { name: "Spaces", exact: true }).click();
        expect(await historyLength(page)).toBe(entries);
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });
  });
}
