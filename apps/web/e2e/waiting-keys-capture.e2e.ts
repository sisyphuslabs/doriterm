// Visual QA captures of the Waiting for input card in the real app (#3269): CAPTURE=1 bunx playwright test
// waiting-keys-capture; CAPTURE_OUT picks the folder (docs/design/app by default).
import { devices } from "@playwright/test";
import { join } from "node:path";
import { agentRow } from "./agents.ts";
import { startAskingAgent } from "./approval-agent.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { expect, test } from "./fixtures.ts";

const OUT = process.env["CAPTURE_OUT"] ?? join(import.meta.dirname, "../../../docs/design/app");
const CONNECTION = JSON.stringify({
  mode: "loopback",
  relayUrl: "",
  directUrl: "",
  hostId: "",
  loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
  token: E2E_TOKEN,
});

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ page: async ({ page }, use) => use(page), serviceWorkers: "block" });

const contextFor = (width: "1440" | "390") =>
  width === "1440" ? { viewport: { width: 1440, height: 900 } } : devices["iPhone 14"];

for (const width of ["1440", "390"] as const) {
  for (const theme of ["day", "night"] as const) {
    test(`waiting keys ${width} ${theme}`, async ({ browser }) => {
      const { defaultBrowserType: _browser, ...use } = { defaultBrowserType: "chromium", ...contextFor(width) };
      const context = await browser.newContext({ ...use, colorScheme: theme === "day" ? "light" : "dark" });
      await context.addInitScript(
        ([chosen, connection]) => {
          localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
          localStorage.setItem("doriface.connection", connection);
        },
        [theme, CONNECTION] as const,
      );
      const name = `keys-cap-${crypto.randomUUID().slice(0, 6)}`;
      const agent = startAskingAgent(name, "keys");
      try {
        const page = await context.newPage();
        await page.goto("/");
        await expect(agentRow(page, name, false)).toBeVisible({ timeout: 20_000 });
        await agentRow(page, name, false).click();
        await expect(page.locator(`[data-waiting-keys="${agent.address}"]`)).toBeVisible({ timeout: 15_000 });
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(OUT, `waiting-keys-${width}-${theme}.png`), animations: "disabled" });
      } finally {
        agent.end();
        await context.close();
      }
    });
  }
}
