import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";
import { openSettingsSection } from "./settings-sections.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/**
 * Every sentence the app says about a host that is gone (#477, #486): the relay's own close code picks one, and a link
 * that closes before the host answers picks another. A fresh load starts a session rather than losing one, so which of
 * the two answers first decides what the row says — all three are the app's own words from `host-failure.ts`.
 */
const NOT_ANSWERING = /Your host isn't (answering|connected right now)|Your host didn't answer in time/;

/** Settings > Host, the group that names the host this device is paired with. */
const paired = (page: Page) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: "Host", exact: true }) });

/**
 * The host's row, the second after "This browser": its title paragraph, then its description (#496). Notices may stand above
 * the rows.
 */
const hostRow = (page: Page) => paired(page).locator("[data-setting-row]").nth(1);
const hostName = (page: Page) => hostRow(page).getByRole("paragraph").first();

async function pair(page: Page, host: FakeRelayHost): Promise<void> {
  await host.route(page);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
  // The fixture seeds loopback settings on every load, so the paired link is seeded again for the loads after this one.
  await page.addInitScript((value) => localStorage.setItem("doriface.connection", value), await stored(page));
}

async function stored(page: Page): Promise<string> {
  const value = await page.evaluate(() => localStorage.getItem("doriface.connection"));
  if (value === null) throw new Error("the app saved no connection");
  return value;
}

for (const width of [1440, 390]) {
  test(`at ${width} px, the row keeps the host's name while the host is down, and after a fresh load (#496)`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const host = await startFakeRelayHost();
    try {
      await page.setViewportSize({ width, height: 900 });
      await pair(page, host);

      await page.goto("/settings");
      // A phone opens on the list of sections; the host's row is on This device (#2914).
      await openSettingsSection(page, "This device");
      await expect(hostRow(page).getByRole("paragraph").nth(1)).toContainText(/^Connected/, { timeout: 30_000 });
      const join = paired(page).getByRole("link", { name: "Join a mesh", exact: true });
      await expect(join).toHaveCount(0);
      const name = (await hostName(page).innerText()).trim();
      const hostId = (JSON.parse(await stored(page)) as { hostId?: string }).hostId ?? "";
      expect(name).not.toBe("");
      expect(name).not.toBe("This browser");
      expect(name).toMatch(/^Paired with /);
      expect(hostId.length).toBeGreaterThan(0);
      expect(name).not.toContain(hostId);
      await page.screenshot({ path: test.info().outputPath("legacy-browser-host.png"), fullPage: true });

      // A later load starts from what the app itself saved, the way a phone that reopens the page does.
      const saved = await stored(page);
      await page.addInitScript((value) => localStorage.setItem("doriface.connection", value), saved);

      await host.stop();
      await expect(paired(page)).toContainText(NOT_ANSWERING, { timeout: 30_000 });
      await expect(paired(page)).not.toContainText("ms round trip");
      await expect(hostName(page)).toHaveText(name);
      expect(await hostName(page).innerText()).not.toContain(hostId);

      await page.reload();
      await openSettingsSection(page, "This device");
      await expect(paired(page)).toContainText(NOT_ANSWERING, { timeout: 30_000 });
      await expect(paired(page)).not.toContainText("ms round trip");
      await expect(join).toBeVisible();
      await expect(join).toHaveAttribute("href", "/join");
      await expect(hostName(page)).toHaveText(name);
      expect(await hostName(page).innerText()).not.toContain(hostId);
    } finally {
      await host.stop();
    }
  });
}
