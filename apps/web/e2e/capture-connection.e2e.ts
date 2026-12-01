import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { openPhoneTerminal } from "./phone-key-bar.ts";
import { readSavedEnv } from "./saved-env.ts";

/**
 * Screenshots of what the page says about its connection in four outages, at a phone's 390 px and a desktop's 1440 px
 * (#2033): a 3 s blip, a 30 s outage, a core restart, and a gap the reattach cannot read back. Run with CAPTURE=1 and
 * CAPTURE_TAG (before/after) on two checkouts to compare; the waits are the outages being pictured.
 */
test.skip(process.env["CAPTURE"] !== "1", "captures run on demand (CAPTURE=1)");
test.use({ serviceWorkers: "block" });

const TAG = process.env["CAPTURE_TAG"] ?? "after";
const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

const hc = (...args: string[]): string => {
  const { hc: bin, env } = readSavedEnv(E2E_HOST_ENV);
  return execFileSync(bin, args, { env: { ...process.env, ...env }, encoding: "utf8" });
};

async function shot(page: Page, width: number, scenario: string): Promise<void> {
  await page.screenshot({ path: join(test.info().outputDir, "..", "captures", `${TAG}-${width}-${scenario}.png`) });
}

async function typed(page: Page, terminal: Locator, line: string, shows: string): Promise<void> {
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(shows, { timeout: 60_000 });
}

for (const width of [390, 1440] as const) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390 });

    async function start(page: Page): Promise<{ readonly link: HcSocket; readonly terminal: Locator }> {
      const link = await routeHcSocket(page);
      let terminal: Locator;
      if (width === 390) terminal = await openPhoneTerminal(page);
      else {
        await page.goto("/");
        terminal = await openNewTerminal(page);
      }
      opened.push((await terminal.getAttribute("data-terminal")) ?? "");
      await typed(page, terminal, "for i in $(seq 1 60); do echo before-$i; done", "before-60");
      return { link, terminal };
    }

    test("a 3 s blip", async ({ page }) => {
      const { link, terminal } = await start(page);
      await link.drop(true);
      await page.waitForTimeout(2_500);
      await shot(page, width, "blip-during");
      link.restore();
      await typed(page, terminal, "echo blip-$((1+1))", "blip-2");
      await shot(page, width, "blip-after");
    });

    test("a 30 s outage", async ({ page }) => {
      test.setTimeout(120_000);
      const { link, terminal } = await start(page);
      await typed(page, terminal, "sleep 2; for i in $(seq 1 300); do echo away-$i; done", "$");
      await link.drop(true);
      await page.waitForTimeout(29_000);
      await shot(page, width, "outage-30s-during");
      link.restore();
      // Past 30 s the page redials on its backoff: the picture after is of the session back, not of its next redial.
      await expect(page.getByRole("status").filter({ hasText: /Reconnecting|Offline/ })).toHaveCount(0, {
        timeout: 60_000,
      });
      await typed(page, terminal, "echo outage-$((1+1))", "outage-2");
      await shot(page, width, "outage-30s-after");
    });

    test("a core restart", async ({ page }) => {
      test.setTimeout(120_000);
      const { terminal } = await start(page);
      hc("server", "restart");
      await page.waitForTimeout(2_000);
      await shot(page, width, "core-restart-during");
      await typed(page, terminal, "echo restart-$((1+1))", "restart-2");
      await shot(page, width, "core-restart-after");
    });

    test("a gap the reattach cannot read back", async ({ page }) => {
      test.setTimeout(180_000);
      const { link, terminal } = await start(page);
      await typed(page, terminal, "sleep 2; for i in $(seq 1 7000); do echo far-$i; done", "$");
      await link.drop(true);
      const address = (await terminal.getAttribute("data-terminal")) ?? "";
      await expect.poll(() => hc("read", address), { timeout: 60_000 }).toContain("far-7000");
      link.restore();
      await typed(page, terminal, "echo gap-$((1+1))", "gap-2");
      await shot(page, width, "real-gap-after");
    });
  });
}
