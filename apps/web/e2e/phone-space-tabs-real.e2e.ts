// #3704: a space's bottom bar is a platform tab bar. Its four tabs are siblings of one screen: a switch never leaves the
// space, never moves the bar, never adds a history entry and never unmounts the tab it leaves, so Back from any tab goes
// where the person came from and coming back to a tab finds it where it was.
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

const bar = (page: Page) => page.getByRole("navigation", { name: "This space" });
const tab = (page: Page, name: string) => bar(page).getByRole("button", { name: new RegExp(`^${name}`) });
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
  await expect(tab(page, "Terminals")).toHaveAttribute("aria-current", "page");
  // The space's own arrival slide has landed before anything is measured.
  await page.evaluate(() => Promise.all(document.getAnimations().map((each) => each.finished.catch(() => undefined))));
}

const PHONES = { "iPhone 14": devices["iPhone 14"], "Pixel 7": devices["Pixel 7"] };

for (const [phoneName, device] of Object.entries(PHONES)) {
  test.describe(`${phoneName} at 390x844`, () => {
    const { defaultBrowserType: _engine, ...metrics } = device;
    test.use({ ...metrics, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

    test("Devices is a tab of the space: the bar, the screen and the Terminals scroll all stay put", async ({
      page,
    }) => {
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
          await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
          expect(await box(bar(page)), `the bar does not move on ${name}`).toEqual(barAt);
          expect(await page.locator("[data-push-layer]").count(), `no screen is pushed for ${name}`).toBe(layers);
          await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
        };
        for (const name of ["Devices", "Files", "Changes", "Devices", "Terminals"])
          // oxlint-disable-next-line no-await-in-loop -- one tap after the other, each measured before the next
          await switchInPlace(name);
        expect(await historyLength(page), "a tab switch is never a history entry").toBe(entries);
        expect(page.url()).not.toContain("dv=1");
        await expect.poll(() => list.evaluate((el) => el.scrollTop), "Terminals is where it was left").toBe(top);
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("Back from Devices goes where the person came from (Spaces), never Agents; after many switches too", async ({
      page,
    }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        await tab(page, "Devices").click();
        await expect(page).toHaveURL(/dv=1/);
        await page.goBack();
        await expect(spacesHeading(page)).toBeVisible({ timeout: 20_000 });

        await page
          .getByRole("button", { name: new RegExp(`^${SPACE}\\b`) })
          .first()
          .click();
        await expect(tab(page, "Terminals")).toHaveAttribute("aria-current", "page", { timeout: 20_000 });
        for (const name of ["Files", "Devices", "Changes", "Terminals", "Devices"])
          // oxlint-disable-next-line no-await-in-loop -- the switches happen in this order, as a person taps them
          await tab(page, name).click();
        await expect(tab(page, "Devices")).toHaveAttribute("aria-current", "page");
        await page.goBack();
        await expect(spacesHeading(page)).toBeVisible({ timeout: 20_000 });
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("a deep link opens the space on its Devices tab, under the space's own bar", async ({ page }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        const space = new URL(page.url()).searchParams.get("s");
        expect(space).not.toBeNull();
        await page.goto(`/?v=spaces&s=${encodeURIComponent(space ?? "")}&dv=1`);
        await expect(tab(page, "Devices")).toHaveAttribute("aria-current", "page", { timeout: 20_000 });
        await expect(page.getByRole("region", { name: "Devices" })).toBeVisible();
        await expect(page.getByRole("button", { name: /^Back to / })).toHaveCount(0);
      } finally {
        addresses.forEach((address) => endAgent("host", address));
      }
    });

    test("the bar stays on the bottom edge through rotation", async ({ page }) => {
      const addresses = seed();
      try {
        await openSpace(page);
        await tab(page, "Devices").click();
        const rotate = async (size: { readonly width: number; readonly height: number }): Promise<void> => {
          await page.setViewportSize(size);
          await expect
            .poll(async () => {
              const at = await box(bar(page));
              return Math.round((at?.y ?? 0) + (at?.height ?? 0));
            })
            .toBe(size.height);
          await expect(tab(page, "Devices")).toHaveAttribute("aria-current", "page");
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
