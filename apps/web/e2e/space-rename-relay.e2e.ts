import { type Browser, expect, type Page, test } from "@playwright/test";
import { pressNewTab } from "./fixtures.ts";
import { pairByLink } from "./helper-program.ts";
import { routeRelaySockets } from "./relay-route.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { type RelayHost, startRelayHost } from "./relay-terminal.ts";
import { RUN_DIR } from "./run-dir.ts";
import { shellEnv } from "./shell-env.ts";

// Two devices paired with one host through the private relay: a space renamed on one shows on the other at once (#395).
// The relay-host helper runs a real host and hc under wrangler dev, so this needs a relay checkout (DORIFACE_RELAY_DIR,
// as `bun run relay:fetch` makes) and is skipped without one.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let host: RelayHost;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  host = await startRelayHost({ env: shellEnv(RUN_DIR) });
});

test.afterAll(() => host?.stop());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });
const spaceRows = (page: Page) =>
  sidebar(page).getByRole("region", { name: "Spaces on connected machine" }).getByRole("button");
const spaceRow = (page: Page, name: string) =>
  sidebar(page).getByRole("button", { name: new RegExp(`^${name}(?: |$)`) });

/** A device of its own (its own storage and key), paired with the relayed host by its link, in the workspace. */
async function pairedDevice(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  // Pairing dials the link's relay; the workspace then dials the production one, as every release build does (#452).
  await routeRelaySockets(page, host.relayUrl);
  await pairByLink(page, await host.pairingFragment());
  return page;
}

test("over the relay, a space renamed on one device shows its new name on the other without a reload", async ({
  browser,
}) => {
  const renamed = `rn395-relay-${test.info().repeatEachIndex}`;
  const one = await pairedDevice(browser);
  const two = await pairedDevice(browser);
  await pressNewTab(one.getByRole("button", { name: "New tab", exact: true }), { timeout: 60_000 });
  const row = spaceRows(one).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const before = (await row.locator('[data-floor="name"]').textContent()) ?? "";
  expect(before).not.toBe("");
  await expect(spaceRow(two, before)).toBeVisible({ timeout: 30_000 });

  await row.hover();
  await sidebar(one)
    .getByRole("button", { name: `More for ${before}` })
    .click();
  await one.getByRole("menuitem", { name: "Rename space…" }).click();
  const dialog = one.getByRole("dialog", { name: `Rename ${before}` });
  await dialog.getByRole("textbox", { name: "Name" }).fill(renamed);
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog).toBeHidden();
  await Promise.all([one, two].map((device) => expect(spaceRow(device, renamed)).toBeVisible({ timeout: 30_000 })));
  await Promise.all([one, two].map((device) => expect(spaceRow(device, before)).toHaveCount(0)));
  // This private core is outside the worker's terminal fixture; end the shell this test opened (#226).
  await spaceRow(one, renamed).hover();
  await sidebar(one)
    .getByRole("button", { name: `More for ${renamed}` })
    .click();
  await one.getByRole("menuitem", { name: "Close space…" }).click();
  await one.getByRole("dialog", { name: "Close space?" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(one.getByRole("dialog", { name: "Close space?" })).toHaveCount(0);
  await Promise.all([one, two].map((device) => expect(spaceRow(device, renamed)).toHaveCount(0)));
  await Promise.all([one.context().close(), two.context().close()]);
});
