// Regression proofs and visual captures for #3552:
// On coarse-pointer (phone & touch tablet) viewports, BrowserBar's URL address field and Back/Forward/Reload buttons
// must sit vertically centered and strictly inside the toolbar row — never climbing into the pane header above or
// protruding below the toolbar divider — while preserving 16px touch input text (no iOS zoom) and 36px desktop parity.
import { devices, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { atRest } from "./at-rest.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const SHOTS_DIR = process.env["QA_SHOTS_DIR"];
const PHASE = process.env["QA_PHASE"] ?? "after";

async function maybeShot(
  page: Page,
  name: string,
  clip?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, `${name}-${PHASE}.png`), ...(clip ? { clip } : {}) });
}

/** A space with a split tab holding two browser panes so PaneFrame renders its slim header above BrowserBar. */
const splitDoc = {
  spaces: [
    {
      id: "spc-web",
      name: "website",
      folder: "",
      tabs: [
        {
          id: "tb-web",
          name: "Browser",
          root: {
            id: "s-web",
            type: "row",
            children: [
              {
                id: "p-left",
                type: "block",
                content: { mod: "doriterm.browser", props: { url: "https://example.com/docs" } },
              },
              {
                id: "p-right",
                type: "block",
                content: { mod: "doriterm.browser", props: { url: "https://terminal.dori.bot/#mesh" } },
              },
            ],
          },
        },
      ],
    },
  ],
};

/** A space with one browser pane carrying a long `via` machine name, for 360px/390px narrow phone checks. */
const phoneDoc = {
  spaces: [
    {
      id: "spc-web",
      name: "website",
      folder: "",
      tabs: [
        {
          id: "tb-web",
          name: "Browser",
          root: {
            id: "s-web",
            type: "row",
            children: [
              {
                id: "p-web",
                type: "block",
                content: {
                  mod: "doriterm.browser",
                  props: { url: "https://terminal.dori.bot/#mesh", via: "remote-workstation-alpha" },
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

async function measureToolbar(page: Page, regionName: string) {
  const pane = page.getByRole("region", { name: regionName });
  await expect(pane).toBeVisible({ timeout: 20_000 });
  const addressInput = pane.getByRole("textbox", { name: "Address" });
  await expect(addressInput).toBeVisible({ timeout: 15_000 });
  await atRest(page);
  return pane.evaluate((section) => {
    const form = section.querySelector("form");
    const addressBox = section.querySelector("[data-slot=browser-address]");
    const input = addressBox?.querySelector("input");
    const buttons = [...(form?.querySelectorAll("button") ?? [])].map((btn) => ({
      label: btn.getAttribute("aria-label") ?? "",
      rect: btn.getBoundingClientRect().toJSON() as DOMRect,
    }));
    const header = section.closest("[data-pane-kind]")?.querySelector("header");
    const formRect = form?.getBoundingClientRect().toJSON() as DOMRect | undefined;
    const addrRect = addressBox?.getBoundingClientRect().toJSON() as DOMRect | undefined;
    const headerRect = header?.getBoundingClientRect().toJSON() as DOMRect | undefined;
    const fontSize = input ? Number.parseFloat(getComputedStyle(input).fontSize) : 0;
    const coarse = matchMedia("(pointer: coarse)").matches;
    return { formRect, addrRect, headerRect, buttons, fontSize, coarse };
  });
}

function assertToolbarContainment(
  label: string,
  m: Awaited<ReturnType<typeof measureToolbar>>,
  opts: { readonly expectCoarse: boolean; readonly maxDesktopHeight?: number },
): void {
  expect(m.coarse, `${label}: pointer media query`).toBe(opts.expectCoarse);
  expect(m.formRect, `${label}: toolbar form exists`).toBeDefined();
  expect(m.addrRect, `${label}: address field exists`).toBeDefined();
  if (!m.formRect || !m.addrRect) return;

  // Address field sits strictly inside the toolbar form vertically and horizontally.
  expect(m.addrRect.top, `${label}: address top >= toolbar top`).toBeGreaterThanOrEqual(m.formRect.top + 2);
  expect(m.addrRect.bottom, `${label}: address bottom <= toolbar bottom`).toBeLessThanOrEqual(m.formRect.bottom - 2);
  expect(m.addrRect.left, `${label}: address left >= toolbar left`).toBeGreaterThanOrEqual(m.formRect.left);
  expect(m.addrRect.right, `${label}: address right <= toolbar right`).toBeLessThanOrEqual(m.formRect.right + 0.5);
  expect(m.addrRect.width, `${label}: address field stays usable`).toBeGreaterThanOrEqual(120);

  // Never overlaps the pane header above it.
  if (m.headerRect) {
    expect(m.addrRect.top, `${label}: address top clears pane header bottom`).toBeGreaterThanOrEqual(
      m.headerRect.bottom + 2,
    );
  }

  // Every nav button sits strictly inside the toolbar and vertically centered with the address field.
  const addrMidY = m.addrRect.top + m.addrRect.height / 2;
  for (const btn of m.buttons) {
    expect(btn.rect.top, `${label}: ${btn.label} top >= toolbar top`).toBeGreaterThanOrEqual(m.formRect.top);
    expect(btn.rect.bottom, `${label}: ${btn.label} bottom <= toolbar bottom`).toBeLessThanOrEqual(m.formRect.bottom);
    const btnMidY = btn.rect.top + btn.rect.height / 2;
    expect(Math.abs(btnMidY - addrMidY), `${label}: ${btn.label} vertically aligned with address`).toBeLessThanOrEqual(
      1.5,
    );
  }

  if (opts.expectCoarse) {
    // Coarse touch target >= 44px on input and >= 16px font-size to avoid iOS Safari auto-zoom.
    expect(m.addrRect.height, `${label}: coarse address height >= 44px`).toBeGreaterThanOrEqual(44);
    expect(m.fontSize, `${label}: coarse input font-size >= 16px`).toBeGreaterThanOrEqual(16);
  } else if (opts.maxDesktopHeight !== undefined) {
    expect(m.formRect.height, `${label}: desktop toolbar stays compact`).toBeLessThanOrEqual(opts.maxDesktopHeight);
  }
}

for (const theme of ["day", "night"] as const) {
  test.describe(`touch phone 390x844 (${theme})`, () => {
    const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 14"];
    test.use({ ...iphone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

    test(`browser toolbar stays strictly inside its row at 390px and 360px (${theme})`, async ({ page }) => {
      setCoreDoc("herdr-app", phoneDoc);
      await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
      await page.addInitScript((chosen) => {
        localStorage.setItem(
          "doriface.appearance",
          JSON.stringify({ mode: chosen === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] }),
        );
      }, theme);

      await page.goto("/?v=spaces");
      await page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first()
        .click({ timeout: 20_000 });
      await page
        .getByRole("button", { name: /^Browser\b/ })
        .first()
        .click({ timeout: 20_000 });

      const metrics390 = await measureToolbar(page, "terminal.dori.bot/#mesh browser");
      await maybeShot(page, `browser-phone-390-${theme}`, { x: 0, y: 0, width: 390, height: 220 });

      await page.setViewportSize({ width: 360, height: 780 });
      const metrics360 = await measureToolbar(page, "terminal.dori.bot/#mesh browser");
      await maybeShot(page, `browser-phone-360-${theme}`, { x: 0, y: 0, width: 360, height: 220 });

      assertToolbarContainment(`phone-390-${theme}`, metrics390, { expectCoarse: true });
      assertToolbarContainment(`phone-360-${theme}`, metrics360, { expectCoarse: true });
    });
  });

  test.describe(`touch tablet split pane 820x1180 (${theme})`, () => {
    const { defaultBrowserType: _engine, ...ipad } = devices["iPad (gen 7)"];
    test.use({ ...ipad, viewport: { width: 820, height: 1180 }, serviceWorkers: "block" });

    test(`split browser pane toolbar does not overlap PaneFrame header or bottom divider (${theme})`, async ({
      page,
    }) => {
      setCoreDoc("herdr-app", splitDoc);
      await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
      await page.addInitScript((chosen) => {
        localStorage.setItem(
          "doriface.appearance",
          JSON.stringify({ mode: chosen === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] }),
        );
      }, theme);

      await page.goto("/");
      const metrics = await measureToolbar(page, "terminal.dori.bot/#mesh browser");
      const clipBox = await page
        .locator('[data-pane-kind="browser"]')
        .filter({ hasText: "terminal.dori.bot/#mesh" })
        .first()
        .boundingBox();
      if (clipBox) {
        await maybeShot(page, `browser-tablet-split-820-${theme}`, {
          x: Math.max(0, Math.floor(clipBox.x) - 8),
          y: Math.max(0, Math.floor(clipBox.y) - 8),
          width: Math.min(820 - Math.max(0, Math.floor(clipBox.x) - 8), Math.ceil(clipBox.width) + 16),
          height: 150,
        });
      }

      assertToolbarContainment(`tablet-split-${theme}`, metrics, { expectCoarse: true });
    });
  });
}

test("desktop fine-pointer 1440x900 keeps 36px BrowserBar height and strict containment", async ({ page }) => {
  setCoreDoc("herdr-app", splitDoc);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const metrics = await measureToolbar(page, "terminal.dori.bot/#mesh browser");
  assertToolbarContainment("desktop-1440", metrics, { expectCoarse: false, maxDesktopHeight: 37 });
});
