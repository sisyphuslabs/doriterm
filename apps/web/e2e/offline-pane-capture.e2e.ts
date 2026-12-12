// An unreachable machine's pane (design screen 8) at 390, 768 and 1440 in both themes:
// CAPTURE=1 CAPTURE_DIR=<dir> bunx playwright test offline-pane-capture
import type { Browser } from "@playwright/test";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { MACHINE_NAME } from "./machine.ts";
import { agentRow, startIdleShell } from "./agents.ts";
import { machineRow, reconnect, switchTo, OFFLINE_BOUND_MS, OFFLINE_TEST_TIMEOUT_MS } from "./machine-switch.ts";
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

for (const theme of THEMES) {
  test(`offline pane ${theme}`, async ({ browser }) => {
    test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
    const { page, close } = await openPage(browser, theme);
    try {
      const name = `offline-${theme}`;
      const address = `${MACHINE_NAME}/${startIdleShell("machine", name)}`;
      const terminal = page.locator(`[data-terminal="${address}"]`);
      await agentRow(page, name, true).click();
      await expect(terminal).toBeVisible({ timeout: 15_000 });
      switchTo("drop");
      const offline = page.getByText(`${MACHINE_NAME} is offline`).filter({ visible: true }).first();
      await expect(offline).toBeVisible({ timeout: OFFLINE_BOUND_MS });
      const shootFrom = async (index: number): Promise<void> => {
        const size = SIZES[index];
        if (size === undefined) return;
        await page.setViewportSize(size);
        if (size.width < 768 && !(await offline.isVisible())) await agentRow(page, name, true).click();
        await expect(offline).toBeVisible({ timeout: 15_000 });
        await expect(page.getByRole("button", { name: "Reconnect" }).filter({ visible: true })).toHaveCount(1);
        await expect(page.getByRole("button", { name: "Open Devices" }).filter({ visible: true })).toHaveCount(1);
        await page.evaluate(() => document.fonts.ready);
        // A status spinner loops forever; only motion that ends (the phone's push) has to settle before the shot.
        await page.waitForFunction(() =>
          document
            .getAnimations()
            .every((motion) => motion.playState !== "running" || motion.effect?.getTiming().iterations === Infinity),
        );
        await page.screenshot({ path: join(OUT, `08-offline-${size.width}-${theme}.png`) });
        return shootFrom(index + 1);
      };
      await shootFrom(0);
    } finally {
      reconnect();
      await close();
    }
  });
}
