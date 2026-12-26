import { devices } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { UNDECIDED_TELEMETRY } from "./telemetry-choice.ts";

test.use({ serviceWorkers: "block", storageState: UNDECIDED_TELEMETRY });

const COLLECTOR_ORIGIN = "https://t.omo.dev";

test.describe("telemetry first-run consent and Settings > Privacy (#3471)", () => {
  test("a build with the feature flag OFF hides consent modal, makes zero external requests, and renders Settings > Privacy cleanly", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", false);
    });
    const externalRequests: string[] = [];
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
        externalRequests.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });

    await page.goto("/");
    await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible();
    await expect(page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" })).toHaveCount(0);
    expect(externalRequests).toEqual([]);

    await page.goto("/settings#privacy");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings.getByText("Collection is paused in this build")).toBeVisible();
    await expect(settings.getByRole("switch", { name: "Usage analytics" })).toBeVisible();
    await expect(settings.getByRole("switch", { name: "Crash reports" })).toBeVisible();
    await expect(settings.getByRole("button", { name: "Turn off all" })).toBeDisabled();
    await expect(settings.getByRole("button", { name: "Delete data…" })).toBeVisible();
    expect(externalRequests).toEqual([]);
  });

  test("first-run consent modal sends zero requests before a choice, refuses Escape, and supports one-click Decline all", async ({
    page,
  }) => {
    const collectorRequests: string[] = [];
    await page.route(`${COLLECTOR_ORIGIN}/**`, (route) => {
      collectorRequests.push(`${route.request().method()} ${route.request().url()}`);
      return route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ status: "ok" }) });
    });
    await page.addInitScript(() => {
      Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true);
    });

    await page.goto("/");
    const modal = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
    await expect(modal).toBeVisible();
    await expect(modal.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "https://doriterm.com/privacy/",
    );
    await expect(modal.getByRole("link", { name: "Telemetry Notice" })).toHaveAttribute(
      "href",
      "https://doriterm.com/telemetry/",
    );

    // Zero outbound telemetry requests and zero install_id before a choice.
    expect(collectorRequests).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem("doriface.telemetry.install-id.v1"))).toBeNull();

    // Escape does not dismiss the first-run choice modal.
    await page.keyboard.press("Escape");
    await expect(modal).toBeVisible();

    // One-click Decline all closes the modal, persists declined state, and sends zero requests.
    await modal.getByRole("button", { name: "Decline all" }).click();
    await expect(modal).toHaveCount(0);
    expect(collectorRequests).toEqual([]);
    const saved = await page.evaluate(() => localStorage.getItem("doriface.telemetry.preferences.v1"));
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      consent: "declined",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });

    // Reloading does not re-open the modal.
    await page.reload();
    await expect(modal).toHaveCount(0);
    expect(collectorRequests).toEqual([]);
  });

  for (const path of ["/", "/pair", "/settings"]) {
    test(`the question comes with the first screen of ${path}, never over a button already shown (#5210)`, async ({
      page,
    }) => {
      await page.addInitScript(() => localStorage.removeItem("doriface.connection"));
      await page.addInitScript(() => {
        Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true);
        let asked = false;
        new MutationObserver(() => {
          asked ||= document.querySelector('[role="alertdialog"]') !== null;
          if (!asked && document.querySelector("button") !== null) Reflect.set(globalThis, "__buttonFirst", true);
        }).observe(document, { childList: true, subtree: true });
      });
      // The question's code comes late, as on a slow computer or network: every other chunk is there before it.
      await page.route(/\/assets\/consent-gate-/, async (route) => {
        const response = await route.fetch();
        await page.waitForTimeout(700);
        await route.fulfill({ response });
      });
      await page.goto(path);
      const modal = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
      await expect(modal).toBeVisible();
      expect(await page.evaluate(() => Reflect.get(globalThis, "__buttonFirst"))).toBeUndefined();
      await modal.getByRole("button", { name: "Decline all" }).click();
      await expect(page.getByRole("button").first()).toBeVisible();
    });
  }

  test("a question that cannot load holds a new device back for two seconds, and one with a machine not at all", async ({
    page,
  }) => {
    await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
    await page.route(/\/assets\/consent-gate-/, () => undefined);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
    // When the first screen was drawn, on the page's own clock: well before the question's limit.
    const drawnAt = await page.evaluate(() => performance.now());
    expect(drawnAt).toBeLessThan(1_900);
    await page.addInitScript(() => localStorage.removeItem("doriface.connection"));
    await page.goto("/pair");
    await expect(page.getByRole("button").first()).toBeVisible();
  });

  test("Settings > Privacy toggles immediately purge local queue on opt-out and Delete data invokes /v1/forget", async ({
    page,
  }) => {
    const forgetBodies: string[] = [];
    await page.route(`${COLLECTOR_ORIGIN}/v1/register`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ key: "e2e-ingest-key" }) }),
    );
    await page.route(`${COLLECTOR_ORIGIN}/v1/logs`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ok" }) }),
    );
    await page.route(`${COLLECTOR_ORIGIN}/v1/forget`, (route) => {
      forgetBodies.push(route.request().postData() ?? "");
      return route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({ status: "scheduled", deadline_days: 30 }),
      });
    });
    await page.addInitScript(() => {
      Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true);
    });

    await page.goto("/");
    const modal = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
    await expect(modal).toBeVisible();
    // Both choices start off: nothing is shared until the person turns it on.
    const modalUsage = modal.getByRole("switch", { name: "Usage analytics" });
    const modalCrash = modal.getByRole("switch", { name: "Crash reports" });
    await expect(modalUsage).toHaveAttribute("aria-checked", "false");
    await expect(modalCrash).toHaveAttribute("aria-checked", "false");
    await expect(modal.getByRole("button", { name: "Continue without sending" })).toBeVisible();
    await modalUsage.click();
    await modalCrash.click();
    await modal.getByRole("button", { name: "Allow selected" }).click();
    await expect(modal).toHaveCount(0);

    // Seed an unsent local queue entry and a 64-hex install_id, then open Settings > Privacy.
    const seededInstallId = "b".repeat(64);
    await page.evaluate((id) => {
      localStorage.setItem("doriface.telemetry.install-id.v1", id);
      localStorage.setItem(
        "doriface.telemetry.queue.v1",
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-000000000001",
            timeMs: 1764900000000,
            eventName: "omo.doriterm_app_started",
            attributes: {
              "log.record.uid": "00000000-0000-4000-8000-000000000001",
              "omo.traffic": "product",
              "omo.channel": "stable",
              "omo.launch_kind": "cold",
            },
          },
        ]),
      );
    }, seededInstallId);

    await page.goto("/settings#privacy");
    const settings = page.getByRole("dialog", { name: "Settings" });
    const usageSwitch = settings.getByRole("switch", { name: "Usage analytics" });
    const crashSwitch = settings.getByRole("switch", { name: "Crash reports" });
    await expect(usageSwitch).toHaveAttribute("aria-checked", "true");
    await expect(crashSwitch).toHaveAttribute("aria-checked", "true");

    // Turning Usage analytics OFF deletes the local queue immediately.
    await usageSwitch.click();
    await expect(usageSwitch).toHaveAttribute("aria-checked", "false");
    expect(await page.evaluate(() => localStorage.getItem("doriface.telemetry.queue.v1"))).toBeNull();

    // Turn off all disables remaining Crash reports in one click.
    await settings.getByRole("button", { name: "Turn off all" }).click();
    await expect(crashSwitch).toHaveAttribute("aria-checked", "false");
    await expect(settings.getByRole("button", { name: "Turn off all" })).toBeDisabled();

    // Delete data triggers confirmation dialog, POSTs /v1/forget with install_id, and clears local install_id.
    await settings.getByRole("button", { name: "Delete data…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete telemetry data?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Delete data" }).click();
    await expect(confirm).toHaveCount(0);

    expect(forgetBodies).toHaveLength(1);
    expect(JSON.parse(forgetBodies[0] ?? "{}")).toEqual({ install_id: seededInstallId });
    expect(await page.evaluate(() => localStorage.getItem("doriface.telemetry.install-id.v1"))).toBeNull();
    await expect(settings.getByText(/Erasure requested/i)).toBeVisible();
  });

  test.describe("mobile 390x844 and light/dark visual layout", () => {
    const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
    test.use({ ...phone, viewport: { width: 390, height: 844 } });

    for (const mode of ["dark", "light"] as const) {
      test(`first-run modal and Privacy settings fit cleanly on mobile in ${mode} theme`, async ({ page }) => {
        await page.addInitScript((themeMode: string) => {
          Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true);
          localStorage.setItem("doriface.appearance", JSON.stringify({ mode: themeMode }));
        }, mode);

        await page.goto("/");
        const modal = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
        await expect(modal).toBeVisible();
        const modalBox = await modal.boundingBox();
        expect(modalBox).not.toBeNull();
        expect((modalBox?.x ?? 0) + (modalBox?.width ?? 0)).toBeLessThanOrEqual(390);

        await modal.getByRole("button", { name: "Decline all" }).click();
        await expect(modal).toHaveCount(0);

        await page.goto("/settings#privacy");
        const settings = page.getByRole("dialog", { name: "Settings" });
        await expect(settings.getByRole("switch", { name: "Usage analytics" })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflow).toBe(false);
      });
    }
  });
});
