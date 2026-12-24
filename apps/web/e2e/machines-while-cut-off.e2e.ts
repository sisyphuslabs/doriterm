import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { PHONE } from "./phone-key-bar.ts";

// While this page's line is down no list of machines claims a live connection: not the sidebar, the phone's Spaces, nor
// Devices. Each lets go once New tab looks off (roster/line-wait.ts), well before the notice at 10 s, and comes back by itself.
test.use({ serviceWorkers: "block" });

const online = (page: Page) => page.locator('[data-machine-dot="online"]').filter({ visible: true });
const hub = (page: Page) => page.locator('[data-slot="devices-hub"]');
/** Before the 10 s of the connection notice, so that notice cannot be what the rows followed. */
const BEFORE_THE_NOTICE = { timeout: 6_000 };

test("on a desktop, the sidebar's rows, the count of Devices and its map", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await expect(online(page).first()).toBeVisible();
  const devices = page.getByRole("button", { name: /^Devices/ }).first();
  await devices.click();
  await expect(
    hub(page)
      .getByLabel(/, Connected/)
      .first(),
  ).toBeVisible();
  await socket.drop(true);
  await expect(online(page)).toHaveCount(0, BEFORE_THE_NOTICE);
  await expect(hub(page).getByLabel(/, Connected/)).toHaveCount(0);
  await expect(
    hub(page)
      .getByLabel(/Not connected to /)
      .first(),
  ).toBeVisible();
  await expect(devices).toContainText("0");
  socket.restore();
  await expect(online(page).first()).toBeVisible({ timeout: 20_000 });
  await expect(
    hub(page)
      .getByLabel(/, Connected/)
      .first(),
  ).toBeVisible();
});

test.describe("on a phone", () => {
  test.use(PHONE);
  test("Spaces shows no machine as connected", async ({ page }) => {
    const socket = await routeHcSocket(page);
    await page.goto("/?v=spaces");
    await expect(online(page).first()).toBeVisible({ timeout: 20_000 });
    await socket.drop(true);
    await expect(online(page)).toHaveCount(0, BEFORE_THE_NOTICE);
    socket.restore();
    await expect(online(page).first()).toBeVisible({ timeout: 20_000 });
  });

  test("Devices shows no machine as connected, and says why", async ({ page }) => {
    const socket = await routeHcSocket(page);
    await page.goto("/?v=devices");
    await expect(hub(page).getByText("Connected", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await socket.drop(true);
    await expect(hub(page).getByText("Connected", { exact: true })).toHaveCount(0, BEFORE_THE_NOTICE);
    await expect(
      hub(page)
        .getByText(/^Not connected to /)
        .first(),
    ).toBeVisible();
    socket.restore();
    await expect(hub(page).getByText("Connected", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  });
});
