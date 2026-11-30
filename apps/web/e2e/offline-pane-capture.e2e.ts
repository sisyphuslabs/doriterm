// An unreachable machine's pane (design screen 8) at 390, 768 and 1440 in both themes:
// CAPTURE=1 CAPTURE_DIR=<dir> bunx playwright test offline-pane-capture
import { type Browser, devices, type Page } from "@playwright/test";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow, newOn, switchOn, switchTo, OFFLINE_BOUND_MS, OFFLINE_TEST_TIMEOUT_MS } from "./machine-switch.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";

const OUT = process.env["CAPTURE_DIR"] ?? join(import.meta.dirname, "../test-results/offline-pane");
const WIDTHS = ["1440", "768", "390"] as const;
const THEMES = ["night", "day"] as const;

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ page: async ({ page }, use) => use(page) });

function sizeOf(width: (typeof WIDTHS)[number]) {
  if (width === "390") return devices["iPhone 14"];
  return { viewport: { width: Number(width), height: width === "768" ? 1024 : 900 } };
}

async function openPage(browser: Browser, width: (typeof WIDTHS)[number], theme: (typeof THEMES)[number]) {
  const { defaultBrowserType: _browser, ...use } = { defaultBrowserType: "chromium", ...sizeOf(width) };
  clearLayouts();
  const context = await browser.newContext({ ...use, colorScheme: theme === "day" ? "light" : "dark" });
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
  for (const width of WIDTHS) {
    test(`offline pane ${width} ${theme}`, async ({ browser }) => {
      test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
      const { page, close } = await openPage(browser, width, theme);
      try {
        await remotePane(page);
        switchTo("off");
        await expect(machineRow(page)).toContainText("offline", { timeout: OFFLINE_BOUND_MS });
        await page.reload();
        const heading = page.getByRole("heading", { name: new RegExp(`^${MACHINE_NAME} is (offline|unreachable)$`) });
        await expect(heading).toBeVisible({ timeout: OFFLINE_BOUND_MS });
        await expect(page.getByRole("button", { name: "Reconnect" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Open Devices" })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(OUT, `08-offline-${width}-${theme}.png`) });
      } finally {
        switchOn();
        await close();
      }
    });
  }
}
