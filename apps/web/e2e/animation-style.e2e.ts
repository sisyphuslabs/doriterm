import { STYLE_TOKENS } from "@doriface/ui";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Settings > Appearance > Animation (#3459 U8): Snappy, Natural or Off, with the system's Reduce Motion forcing Off.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

/** What base.css leaves animating under reduced motion: colours and opacity, never travel. */
const REDUCED_TRANSITIONS = "opacity, background-color, color, border-color";

const animation = (page: Page) => page.getByLabel("Animation", { exact: true });

async function choose(page: Page, style: "Snappy" | "Natural" | "Off"): Promise<void> {
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Appearance" }).click();
  await animation(page).getByRole("button", { name: style }).click();
  await expect(animation(page).getByRole("button", { name: style })).toHaveAttribute("aria-pressed", "true");
}

const rootVariable = (page: Page, name: string) =>
  page.evaluate((property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(), name);

test("Snappy retimes the CSS motion tokens to its own, and the pick survives a reload", async ({ page }) => {
  await choose(page, "Snappy");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");
  expect(await rootVariable(page, "--duration-spring-screen")).toBe(
    `${STYLE_TOKENS.snappy.duration["spring-screen"]}ms`,
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");
  expect(await rootVariable(page, "--duration-card")).toBe(`${STYLE_TOKENS.snappy.duration.card}ms`);

  await choose(page, "Natural");
  expect(await rootVariable(page, "--duration-spring-screen")).toBe(
    `${STYLE_TOKENS.natural.duration["spring-screen"]}ms`,
  );
});

test("Off keeps only colour and opacity transitions while the system's motion is on", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await choose(page, "Natural");
  await expect(page.locator("body")).toHaveCSS("transition-property", "all");
  await choose(page, "Off");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await expect(page.locator("body")).toHaveCSS("transition-property", REDUCED_TRANSITIONS);
});

test("the system's Reduce Motion stops travel before any script runs", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  // No script ran, so nothing set data-motion: the stylesheet alone answers the system.
  await expect(page.locator("html")).not.toHaveAttribute("data-motion", /.*/);
  await expect(page.locator("body")).toHaveCSS("transition-property", REDUCED_TRANSITIONS);
  await context.close();
});

test("under the system's Reduce Motion the setting shows Off and cannot be changed", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Appearance" }).click();
  await expect(animation(page).getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
  await expect(animation(page).getByRole("button", { name: "Snappy" })).toBeDisabled();
  await expect(page.getByText("Reduce Motion is on in this device's settings")).toBeVisible();
});
