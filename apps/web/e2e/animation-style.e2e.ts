import { STYLE_TOKENS } from "@doriface/ui";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { inserted, ready } from "./motion-watch.ts";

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

/** A duration token on <html>, in ms: the production build writes tokens.css's 618ms as .618s. */
const rootMs = (page: Page, name: string) =>
  page.evaluate((property) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
    return Number.parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
  }, name);

test("Snappy retimes the CSS motion tokens to its own, and the pick survives a reload", async ({ page }) => {
  await choose(page, "Snappy");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");
  expect(await rootMs(page, "--duration-spring-screen")).toBe(STYLE_TOKENS.snappy.duration["spring-screen"]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");
  expect(await rootMs(page, "--duration-card")).toBe(STYLE_TOKENS.snappy.duration.card);

  await choose(page, "Natural");
  expect(await rootMs(page, "--duration-spring-screen")).toBe(STYLE_TOKENS.natural.duration["spring-screen"]);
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

test("Settings closed right after picking Snappy leaves on Snappy's timing, not the one it opened with", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  // Opened from the workspace, as a person opens it: only then does closing it leave as a picture (leave-motion.ts).
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Appearance" }).click();
  await animation(page).getByRole("button", { name: "Snappy" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");

  const closing = await inserted(page, "[data-leaving]:has(*)");
  await page.keyboard.press("Escape");
  expect((await closing()).motions).toEqual([
    { what: "opacity,transform", duration: STYLE_TOKENS.snappy.duration["spring-screen"] },
  ]);
});

test("the system's Reduce Motion turns a saved Snappy off while it is on, and Snappy comes back when it goes", async ({
  page,
}) => {
  await choose(page, "Snappy");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  expect(await rootMs(page, "--duration-spring-screen")).toBe(STYLE_TOKENS.natural.duration["spring-screen"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "snappy");
  expect(await rootMs(page, "--duration-spring-screen")).toBe(STYLE_TOKENS.snappy.duration["spring-screen"]);
  await expect(animation(page).getByRole("button", { name: "Snappy" })).toHaveAttribute("aria-pressed", "true");
});

test("under the system's Reduce Motion the setting shows Off and cannot be changed", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Appearance" }).click();
  await expect(animation(page).getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
  await expect(animation(page).getByRole("button", { name: "Snappy" })).toBeDisabled();
  await expect(page.getByText("Reduce Motion is on in this device's settings")).toBeVisible();
});
