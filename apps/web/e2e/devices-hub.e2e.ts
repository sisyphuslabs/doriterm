import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });
// The hub reads its rows in List; #3285 opens it on a Map by default, so these specs pin List up front.
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("doriterm.devices.view", "list")));

// These specs read the hub's rows: the List view, which this device keeps once chosen (the map is the default, #3273).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("doriterm.devices.view", "list"));
});

const footerOf = (page: Page) =>
  page.getByRole("complementary", { name: "Workspace" }).locator('[data-slot="sidebar-footer"]');

test("Devices in the sidebar footer opens the hub as a tab that stays after a reload (#3091)", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await footerOf(page)
    .getByRole("button", { name: /^Devices, \d+ of \d+ machines reachable$/ })
    .click();
  const hub = page.locator('[data-slot="devices-hub"]');
  await expect(hub.getByRole("heading", { name: "Devices", level: 1 })).toBeVisible();
  const machines = hub.getByRole("region", { name: /^Machines/ });
  const studio = machines.getByRole("listitem").filter({ hasText: "studio" });
  await expect(studio).toContainText("This machine");
  await expect(studio).toContainText("Connected");
  // The e2e's added machine is reached through a test command, which the hub leaves out rather than calling it "command".
  const added = machines.getByRole("listitem").filter({ hasText: "build-box" });
  await expect(added).toContainText("Connected");
  await expect(added).not.toContainText("command");
  await expect(page.getByRole("tab", { name: /Devices/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("devices-1440.png") });

  // The tab is in the core's layout document, so a reload (or another device) shows it again.
  await page.reload();
  await expect(page.getByRole("tab", { name: /Devices/ })).toBeVisible({ timeout: 15_000 });

  // A second open shows the same tab rather than adding another.
  await footerOf(page)
    .getByRole("button", { name: /^Devices/ })
    .click();
  await expect(page.getByRole("tab", { name: /Devices/ })).toHaveCount(1);
});

// Edges measured from mockups 04 (1440x900 night) and 11 (1024x768 day): the Machines list's border runs 308..1400 and
// 308..984 (40 px in from the pane on either side), and the title's box starts at 76 (its cap ink at 83). #3195
for (const shot of [
  { width: 1440, height: 900, scheme: "dark", right: 1400 },
  { width: 1024, height: 768, scheme: "light", right: 984 },
] as const) {
  test(`at ${shot.width} the hub's column and title sit where the mockup puts them, and the bar counts machines (#3195)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: shot.scheme });
    await page.setViewportSize({ width: shot.width, height: shot.height });
    await page.goto("/");
    await footerOf(page)
      .getByRole("button", { name: /^Devices/ })
      .click();
    const hub = page.locator('[data-slot="devices-hub"]');
    const list = hub.getByRole("region", { name: /^Machines/ }).getByRole("list");
    await expect(list).toBeVisible();
    const column = await list.boundingBox();
    const title = await hub.getByRole("heading", { name: "Devices", level: 1 }).boundingBox();
    expect(Math.abs((column?.x ?? 0) - 308)).toBeLessThanOrEqual(8);
    expect(Math.abs((column?.x ?? 0) + (column?.width ?? 0) - shot.right)).toBeLessThanOrEqual(8);
    expect(Math.abs((title?.y ?? 0) - 76)).toBeLessThanOrEqual(8);
    // With the Devices panel focused the bar's place item counts the machines that answer, as the mockup's does.
    await expect(page.locator("[data-status-machine]")).toContainText(/^Machine: \d+ of \d+ machines reachable$/);
  });
}

test("the hub's header opens Connect a device on the kind it names (#3091)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await footerOf(page)
    .getByRole("button", { name: /^Devices/ })
    .click();
  const hub = page.locator('[data-slot="devices-hub"]');
  const dialog = page.getByRole("dialog", { name: "Connect a device" });

  await hub.getByRole("button", { name: "Add machine" }).click();
  await expect(dialog).toContainText("doriface-host pair");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await hub.getByRole("button", { name: "Pair a phone" }).click();
  await expect(dialog).not.toContainText("doriface-host pair");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Open Devices in the command palette shows the hub (#3091)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Command palette" }).first().click();
  await page.keyboard.type("Open Devices");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-slot="devices-hub"]')).toBeVisible();
});

test("at 390 px the phone's Devices tab shows the hub under its own title (#3091)", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Devices" }).click();
  await expect(page.getByRole("heading", { name: "Devices", level: 1 })).toHaveCount(1);
  const hub = page.locator('[data-slot="devices-hub"]');
  await expect(
    hub
      .getByRole("region", { name: /^Machines/ })
      .getByRole("listitem")
      .filter({ hasText: "studio" }),
  ).toContainText("Connected");
  await expect(hub.getByRole("button", { name: "Add machine" })).toBeVisible();
  const overflow = await hub.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBe(0);
  await page.screenshot({ path: info.outputPath("devices-390.png") });
});
