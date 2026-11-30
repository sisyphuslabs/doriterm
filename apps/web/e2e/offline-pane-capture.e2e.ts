// An unreachable machine's pane (design screen 8) at 390, 768 and 1440 in both themes:
// CAPTURE=1 CAPTURE_DIR=<dir> bunx playwright test offline-pane-capture
import { type Browser, type Page } from "@playwright/test";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow, newOn, reconnect, switchTo, OFFLINE_BOUND_MS, OFFLINE_TEST_TIMEOUT_MS } from "./machine-switch.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";

const OUT = process.env["CAPTURE_DIR"] ?? join(import.meta.dirname, "../test-results/offline-pane");
const SIZES = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;
const THEMES = ["night", "day"] as const;

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ page: async ({ page }, use) => use(page) });

async function openPage(browser: Browser, theme: (typeof THEMES)[number]) {
  clearLayouts();
  const context = await browser.newContext({ viewport: SIZES[0], colorScheme: theme === "day" ? "light" : "dark" });
  const connection = {
    mode: "loopback",
    relayUrl: "",
    directUrl: "",
    hostId: "",
    loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
    token: E2E_TOKEN,
  };
  await context.addInitScript(
    ([chosen, stored]) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
      localStorage.setItem("doriface.connection", stored);
    },
    [theme, JSON.stringify(connection)] as const,
  );
  const page = await context.newPage();
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 30_000 });
  return { page, close: () => context.close() };
}

async function remotePane(page: Page): Promise<void> {
  await newOn(page).click({ force: true });
  const focused = page.locator('[data-focused="true"] [data-terminal]');
  await expect(focused).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/t[0-9a-z]+$`), {
    timeout: 15_000,
  });
}

for (const theme of THEMES) {
  test(`offline pane ${theme}`, async ({ browser }) => {
    test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
    const { page, close } = await openPage(browser, theme);
    try {
      await remotePane(page);
      switchTo("drop");
      const offline = page.getByText(`${MACHINE_NAME} is offline`).filter({ visible: true }).first();
      await expect(offline).toBeVisible({ timeout: OFFLINE_BOUND_MS });
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await expect(offline).toBeVisible();
        await expect(page.getByRole("button", { name: "Reconnect" }).filter({ visible: true })).toHaveCount(1);
        await expect(page.getByRole("button", { name: "Open Devices" }).filter({ visible: true })).toHaveCount(1);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(OUT, `08-offline-${size.width}-${theme}.png`) });
      }
    } finally {
      reconnect();
      await close();
    }
  });
}
