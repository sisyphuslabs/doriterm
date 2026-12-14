// Phone navigation captures for the mobile UX audit (2026-12-13): each root list, a space's three views, Devices as a list
// and as a map, and an open terminal, at two iPhone widths in both themes. CAPTURE=1 MOBILE_UX_OUT=<dir> bunx playwright
// test capture-mobile-ux
import type { Page } from "@playwright/test";
import { join } from "node:path";
import { agentRow } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { endStarted, openWebsite, seedWebsite, startMockupAgents } from "./capture-phone-mockup-shots.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";

const OUT = process.env["MOBILE_UX_OUT"] ?? join(import.meta.dirname, "../test-results/mobile-ux");

const CONNECTED = JSON.stringify({
  mode: "loopback",
  relayUrl: "",
  directUrl: "",
  hostId: "",
  loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
  token: E2E_TOKEN,
});

/** iPhone 16 / 16 Pro Max CSS sizes: the audit's two widths. */
const PHONES = [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
] as const;

/**
 * Presses the control named `name` and waits until the UI says it took: a toggle reads pressed, a tab reads current. False
 * when this build has no such control (the shot is skipped, not failed).
 */
const pick = async (page: Page, name: string): Promise<boolean> => {
  const target = page.getByRole("button", { name, exact: true }).first();
  if ((await target.count()) === 0) return false;
  await target.click();
  await expect(target).toHaveAttribute(
    (await target.getAttribute("aria-pressed")) === null ? "aria-current" : "aria-pressed",
    /^(true|page)$/,
  );
  return true;
};

/** The Devices hub is on screen with its view switch, before a view is picked. */
const openDevices = async (page: Page): Promise<void> => {
  await page.goto("/?v=devices");
  await expect(page.getByRole("group", { name: "Show devices as" })).toBeVisible({ timeout: 20_000 });
};

interface MobileShot {
  readonly name: string;
  /** Goes to the screen and waits for its state; false when this build has no such screen (skipped, not failed). */
  readonly run: (page: Page) => Promise<boolean>;
}

const SHOTS: readonly MobileShot[] = [
  {
    name: "agents",
    run: async (page) => {
      await page.goto("/");
      await expect(agentRow(page, "migrate-db", true)).toBeVisible({ timeout: 20_000 });
      return true;
    },
  },
  {
    name: "spaces",
    run: async (page) => {
      await page.goto("/");
      await expect(agentRow(page, "migrate-db", true)).toBeVisible({ timeout: 20_000 });
      return pick(page, "Spaces");
    },
  },
  { name: "space-terminals", run: async (page) => (await openWebsite(page), true) },
  { name: "space-files", run: async (page) => (await openWebsite(page), pick(page, "Files")) },
  { name: "space-changes", run: async (page) => (await openWebsite(page), pick(page, "Changes")) },
  { name: "devices-list", run: async (page) => (await openDevices(page), pick(page, "List")) },
  {
    name: "devices-map",
    run: async (page) => {
      await openDevices(page);
      if (!(await pick(page, "Map"))) return false;
      await expect(page.locator('[data-slot="dmap-node"]').first()).toBeVisible({ timeout: 20_000 });
      return true;
    },
  },
  {
    name: "terminal",
    run: async (page) => {
      await openWebsite(page);
      await page
        .getByRole("button", { name: /\bdocs\b/ })
        .first()
        .click();
      await expect(page.getByRole("toolbar", { name: "Terminal keys" })).toBeVisible({ timeout: 20_000 });
      return true;
    },
  },
];

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ page: async ({ page }, use) => use(page), serviceWorkers: "block" });

for (const phone of PHONES) {
  for (const theme of ["day", "night"] as const) {
    for (const shot of SHOTS) {
      test(`${shot.name} ${phone.width} ${theme}`, async ({ browser }) => {
        clearLayouts();
        seedWebsite(startMockupAgents());
        const context = await browser.newContext({
          viewport: phone,
          deviceScaleFactor: 3,
          isMobile: true,
          hasTouch: true,
          colorScheme: theme === "day" ? "light" : "dark",
        });
        await context.addInitScript(
          ([chosen, stored]) => {
            localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
            localStorage.setItem("doriface.connection", stored);
          },
          [theme, CONNECTED] as const,
        );
        const page = await context.newPage();
        try {
          const reached = await shot.run(page);
          test.skip(!reached, `${shot.name} is not a screen of this build`);
          // Every switch, push and slide has landed before the frame is taken.
          await atRest(page);
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({
            path: join(OUT, `${shot.name}-${phone.width}-${theme === "day" ? "light" : "dark"}.png`),
            animations: "disabled",
          });
        } finally {
          endStarted();
          await context.close();
        }
      });
    }
  }
}
