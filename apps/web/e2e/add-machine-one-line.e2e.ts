// #668: connecting a computer is one command. The dialog asks this host for a single-use mesh offer and shows the line to run on
// the machine to add; running what that line runs (doriface-host mesh join with its link) on a second machine admits it
// to this host's mesh, which the host writes back and the dialog reports with no second step. Each host keeps its own
// uplink on the fake relay, so clients can reach the joiner directly.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";
import { switchConnectTab } from "./connect-tabs.ts";
import { typeDigitsIn } from "./type-digits.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

async function pair(page: Page, host: FakeRelayHost): Promise<void> {
  await host.route(page);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page.getByRole("link", { name: "Open terminals" }).click({ timeout: 30_000 });
}

test("the dialog's one line, run on a second machine, joins it to this host's mesh and the dialog says so", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const host = await startFakeRelayHost();
  try {
    await pair(page, host);
    await page.getByRole("button", { name: "Connect a device" }).click({ timeout: 60_000 });
    const dialog = page.getByRole("dialog", { name: "Connect a device" });
    // A computer joins from the Computer tab; the sheet opens on a phone or browser.
    await switchConnectTab(dialog, "Computer");
    const command = dialog.getByLabel("Join command");
    await expect(command).toBeVisible({ timeout: 30_000 });
    const text = (await command.innerText()).trim();
    const match = /^curl -fsSL https:\/\/get\.doriterm\.com \| DORIFACE_JOIN='(doriface:\/\/pair#[^']+)' sh$/.exec(
      text,
    );
    const link = match?.[1] ?? "";
    expect(new URLSearchParams(link.split("#")[1]).get("m")).toBe("1");
    await expect(dialog.getByRole("status")).toContainText("Waiting for the machine to join");

    // A device is connected already, this browser: the new machine shows six digits, typed here.
    expect(await host.join(link, typeDigitsIn(dialog))).toBe("joiner");
    await expect(dialog.getByText("joiner joined this host's mesh")).toBeVisible({ timeout: 60_000 });
    // The hand-run steps are still there, folded under Advanced.
    await dialog.getByText("Advanced: pair and add by hand").click();
    await expect(dialog.getByText("doriface-host pair", { exact: true })).toBeVisible();
  } finally {
    await host.stop();
  }
});
