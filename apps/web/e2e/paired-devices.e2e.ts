import { PAIRED_DEVICES_DOC } from "@doriface/protocol";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

const devices = [
  { name: "phone", id: "3FA94C0E", pairedAt: "2026-11-06T07:00:00.000Z" },
  { name: "laptop", id: "AB12CD34", pairedAt: "2026-11-05T09:30:00.000Z" },
];

test.use({ serviceWorkers: "block" });

/**
 * Settings > This device (Host) with the desktop shell's two calls answered by a fake, which is the only way a browser spec
 * can reach them: the real ones arrive over IPC from the shell that spawned this computer's host.
 */
test("settings lists this computer's paired devices and asks before revoking one", async ({ page }, info) => {
  // The shell's list follows its revokes, as the host's does: the page lists again on every mesh status change.
  await page.addInitScript((paired) => {
    let listed = paired;
    Reflect.set(window, "doriface", {
      pairedDevices: async () => ({ state: "listed", devices: listed }),
      revokeDevice: async (id: string) => {
        const device = listed.find((each) => each.id === id);
        listed = listed.filter((each) => each.id !== id);
        return { state: "revoked", device, devices: listed };
      },
    });
  }, devices);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings");
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Host", exact: true }) });
  await expect(section.getByText("3FA94C0E", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(section.getByRole("button", { name: "Revoke" })).toHaveCount(2);
  await info.attach("paired-devices.png", { body: await page.screenshot(), contentType: "image/png" });

  await section.getByRole("button", { name: "Revoke" }).first().click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Revoke phone?")).toBeVisible();
  // A question with a destructive answer has no default: focus is on the question, so Enter revokes nothing (#1495).
  await expect(dialog).toBeFocused();
  await info.attach("revoke-confirm.png", { body: await page.screenshot(), contentType: "image/png" });
  await dialog.getByRole("button", { name: "Revoke" }).click();

  await expect(section.getByText("3FA94C0E", { exact: false })).toHaveCount(0, { timeout: 20_000 });
  await expect(section.getByRole("button", { name: "Revoke" })).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: "phone can no longer reach this computer" })).toBeVisible();
});

for (const { name, width, height } of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
])
  test(`a pairing is told above the devices on ${name} until it is put away on this device`, async ({ page }, info) => {
    const claude = {
      id: "p1",
      kind: "agent",
      name: "claude",
      fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
      pairedAt: "2026-12-20T12:00:00.000Z",
      unasked: true,
    };
    const phone = { ...claude, id: "p2", kind: "device", name: "phone", unasked: false };
    setCoreDoc(PAIRED_DEVICES_DOC, { v: 1, self: "host-1", devices, recent: [claude, phone] });
    await page.setViewportSize({ width, height });
    await page.goto("/settings#device");
    const notices = page.locator("[data-pairing-notice]");
    await expect(notices).toHaveCount(2, { timeout: 20_000 });
    await expect(notices.first()).toContainText('A device that calls itself "phone" was paired');
    await expect(notices.last()).toContainText("and nobody was asked");
    await expect(notices.last()).toContainText("To disconnect, do it on this computer or in the desktop app.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const path = info.outputPath(`pairing-notices-${name}.png`);
    await page.screenshot({ path });
    await notices.first().getByRole("button", { name: "Dismiss" }).click();
    await expect(notices).toHaveCount(1);
    await page.reload();
    await expect(notices).toHaveCount(1, { timeout: 20_000 });
    await expect(notices).toContainText("claude");
  });
