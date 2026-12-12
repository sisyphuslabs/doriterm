import { expect, test } from "@playwright/test";

const phone = { width: 390, height: 844 };
test.use({ viewport: phone });

test("the app stays reachable while the menu opens, closes and changes layout", async ({ page }) => {
  await page.goto("/");
  const header = page.getByRole("banner");
  const app = header.getByRole("link", { name: "Open the app" });
  const menu = header.getByRole("button", { name: "Menu" });
  const sections = header.getByRole("navigation", { name: "Sections" });
  await expect(app).toHaveAttribute("href", "https://app.doriterm.com");
  await expect(app).toBeInViewport({ ratio: 1 });
  await expect(sections).toBeHidden();
  await menu.click();
  await expect(sections).toBeVisible();
  await expect(app).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(sections).toBeHidden();
  await menu.click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(menu).toBeHidden();
  await expect(sections).toBeVisible();
  await expect(header.locator("[aria-controls=nav-options]")).toHaveAttribute("aria-expanded", "false");
  await page.setViewportSize(phone);
  await expect(menu).toBeVisible();
  await expect(sections).toBeHidden();
  await menu.click();
  await sections.getByRole("link", { name: "Mesh" }).click();
  await expect(page).toHaveURL(/#mesh$/);
  await expect(sections).toBeHidden();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the phone header still links to the app and each section", async ({ page }) => {
    await page.goto("/");
    const header = page.getByRole("banner");
    await expect(header.getByRole("link", { name: "Open the app" })).toBeInViewport({ ratio: 1 });
    const sections = header.getByRole("navigation", { name: "Sections" });
    await expect(sections.getByRole("link")).toHaveCount(5);
    await sections.getByRole("link", { name: "Platforms" }).click();
    await expect(page).toHaveURL(/#everywhere$/);
    await expect(page.locator("#everywhere")).toBeInViewport();
  });
});
