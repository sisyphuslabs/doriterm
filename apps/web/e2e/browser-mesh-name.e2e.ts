import { devices, expect, test } from "@playwright/test";
import { routeOnlyRelay, shownDigits } from "./browser-mesh-page.ts";
import { startFakeRelayHost } from "./relay-route.ts";

for (const phone of [false, true]) {
  test(`a joined ${phone ? "phone" : "desktop"} shows the mesh name of its connection (#1902)`, async ({
    browser,
    baseURL,
  }) => {
    const host = await startFakeRelayHost({ terminal: true });
    const context = await browser.newContext({
      ...(phone ? devices["iPhone 14"] : { viewport: { width: 1440, height: 900 } }),
      ...(baseURL === undefined ? {} : { baseURL }),
      serviceWorkers: "block",
    });
    try {
      const page = await context.newPage();
      await routeOnlyRelay(page, host);
      const offer = await host.meshOffer();
      await page.goto(offer.link);
      await page.getByLabel("This browser's name").fill("desktop-browser");
      await page.getByRole("button", { name: "Join", exact: true }).click();
      const pending = await host.pendingJoin();
      const digits = await shownDigits(page);
      await page.getByRole("button", { name: "The codes match", exact: true }).click();
      await host.answerJoin(pending.nonce, digits, true);
      await expect(page.getByRole("list", { name: "Machines", exact: true })).toContainText("Online", {
        timeout: 25_000,
      });
      // The join founded the mesh; now the host's own member takes a mesh name its hc core does not have, as
      // `doriface-host mesh rename` gives it: hc still answers as "studio".
      await host.renameSelf("studio-mesh");
      await page.reload();
      await expect(page.getByRole("list", { name: "Machines", exact: true })).toContainText("studio-mesh", {
        timeout: 25_000,
      });
      await page.goto("/");
      await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
      // One machine, one name: the workspace names it as Settings > Machines does, never by what its hc calls itself.
      if (phone) {
        await page
          .getByRole("navigation", { name: "Sections" })
          .getByRole("button", { name: "Spaces", exact: true })
          .click();
        // The Spaces line says how the phone reaches its machines and names none of them (#2531), so never by hc's name.
        const line = page.getByRole("contentinfo");
        await expect(line).toContainText("Relay");
        await expect(line).not.toContainText(/studio(?!-mesh)/);
        return;
      }
      const status = page.getByRole("contentinfo");
      await expect(status).toContainText("Machine: studio-mesh", { timeout: 20_000 });
      await expect(status).not.toContainText(/Machine: studio(?!-mesh)/);
    } finally {
      await context.close();
      await host.stop();
    }
  });
}
