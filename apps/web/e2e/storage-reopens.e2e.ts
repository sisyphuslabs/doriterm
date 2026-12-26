import { expect, test } from "./fixtures.ts";
import { PHONE, storedKeyBar } from "./phone-key-bar.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block", ...PHONE });

test("a setting is saved after the browser closed the page's storage, without a reload (#4940)", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsSection(page, "Key bar");
  await page.getByRole("button", { name: "Add Control Z", exact: true }).click();
  await expect.poll(() => storedKeyBar(page)).toContain("ctrl-z");
  await page.evaluate(() => Reflect.set(window, "__sameLoad", true));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: new URL(page.url()).origin, storageTypes: "indexeddb" });
  await expect.poll(() => storedKeyBar(page)).toEqual([]);

  await page.getByRole("button", { name: "Add Control R", exact: true }).click();
  await expect.poll(() => storedKeyBar(page)).toContain("ctrl-r");
  expect(await page.evaluate(() => Reflect.get(window, "__sameLoad"))).toBe(true);
});
