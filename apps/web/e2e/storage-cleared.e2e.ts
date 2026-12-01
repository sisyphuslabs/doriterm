// A device whose storage the browser cleared launches with no identity. The Worker's HttpOnly marker outlives the wipe
// and names the container that was paired, so Join a mesh tells a cleared Safari tab, a cleared Home Screen app and a
// sibling container (iOS copies Safari's cookies into an app added to the Home Screen) apart, and a device that was
// never paired sees plain Join a mesh. The marker is stubbed here: the e2e server serves no Worker.
import { expect, test } from "@playwright/test";

const JOIN = { name: "Join a mesh", exact: true };

const cases = [
  { installed: false, mark: { paired: false, container: null, kept: null }, shown: null },
  { installed: false, mark: { paired: true, container: "tab", kept: "best-effort" }, shown: "cleared-tab" },
  { installed: false, mark: { paired: true, container: "app", kept: "kept" }, shown: "sibling" },
  { installed: false, mark: { paired: true, container: null, kept: null }, shown: "cleared-app" },
  { installed: true, mark: { paired: true, container: "app", kept: "kept" }, shown: "cleared-app" },
  { installed: true, mark: { paired: true, container: "tab", kept: "kept" }, shown: "sibling" },
] as const;

for (const { installed, mark, shown } of cases) {
  test(`an empty ${installed ? "Home Screen" : "tab"} launch with mark ${JSON.stringify(mark)} shows ${shown}`, async ({
    page,
  }) => {
    if (installed) await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    await page.route("**/storage-mark", (route) => route.fulfill({ json: mark }));
    await page.goto("/");
    await expect(page.getByRole("heading", JOIN)).toBeVisible({ timeout: 15_000 });
    const notice = page.locator("[data-storage-mark]");
    if (shown === null) await expect(notice).toHaveCount(0);
    else await expect(notice).toHaveAttribute("data-storage-mark", shown);
  });
}
