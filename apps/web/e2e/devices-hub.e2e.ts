import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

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
