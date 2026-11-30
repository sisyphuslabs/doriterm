// A device whose storage the browser cleared (iOS does this to a Home Screen app) launches with no identity. The Worker's
// HttpOnly marker outlives the wipe, so the launch says the storage was cleared instead of greeting a new device, and a
// device that was never paired sees plain Join a mesh. The marker is stubbed here: the e2e server serves no Worker.
import { expect, test } from "@playwright/test";

const JOIN = { name: "Join a mesh", exact: true };

for (const paired of [true, false]) {
  test(`an empty launch with marker paired=${paired} ${paired ? "says the storage was cleared" : "shows no notice"}`, async ({
    page,
  }) => {
    await page.route("**/storage-mark", (route) => route.fulfill({ json: { paired } }));
    await page.goto("/");
    await expect(page.getByRole("heading", JOIN)).toBeVisible({ timeout: 15_000 });
    const notice = page.getByRole("status").filter({ hasText: "This device's storage was cleared" });
    await expect(notice).toHaveCount(paired ? 1 : 0);
  });
}
