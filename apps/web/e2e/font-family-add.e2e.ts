import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const openTerminalSettings = async (page: Page) => {
  await page.goto("/settings");
  await page
    .getByRole("tab", { name: "Terminal" })
    .or(page.getByRole("button", { name: "Terminal" }))
    .first()
    .click();
};
const addButton = (page: Page, key: string) => page.getByRole("button", { name: `Add ${key}`, exact: true });

test("adding a font-family puts the cursor in the new field, and Enter hands focus back to Add", async ({ page }) => {
  await openTerminalSettings(page);
  const add = page.getByRole("button", { name: "Add font-family", exact: true });
  await add.click();
  const field = page.getByPlaceholder("Family name");
  await expect(field).toBeFocused();

  await page.keyboard.type("Courier New");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "font-family" }).last()).toHaveValue("Courier New");
  await expect(add).toBeFocused();
});

test("an Enter that leaves the new field open does not pull a later Tab back to Add", async ({ page }) => {
  await openTerminalSettings(page);

  await addButton(page, "font-family").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Menlo");
  await page.keyboard.press("Tab");
  await expect(addButton(page, "font-family-bold")).toBeFocused();
  await expect(page.getByRole("textbox", { name: "font-family" }).last()).toHaveValue("Menlo");

  await addButton(page, "font-feature").click();
  const feature = page.getByPlaceholder("-calt");
  await page.keyboard.type("!!!");
  await page.keyboard.press("Enter");
  await expect(feature).toBeFocused();
  await feature.fill("-calt");
  await page.keyboard.press("Tab");
  await expect(addButton(page, "font-variation")).toBeFocused();
});

const addFeature = async (page: Page, value: string) => {
  await addButton(page, "font-feature").click();
  const field = page.getByPlaceholder("-calt");
  await field.fill(value);
  await field.press("Enter");
};

test("removing a duplicate keeps the other entry's invalid text and reason", async ({ page }) => {
  await openTerminalSettings(page);
  await addFeature(page, "-calt");
  await addFeature(page, "-calt");
  const fields = page.getByRole("textbox", { name: "font-feature", exact: true });
  const reason = page.getByText("expects features like -calt or ss01", { exact: true });
  await fields.nth(1).fill("!!!");
  await fields.nth(1).press("Enter");
  await expect(reason).toBeVisible();
  const remove = page.getByRole("button", { name: "Remove -calt", exact: true });
  await remove.first().click();
  await expect(fields).toHaveCount(1);
  await expect(fields).toHaveValue("!!!");
  await expect(fields).toHaveAttribute("aria-invalid", "true");
  await expect(reason).toBeVisible();
  await remove.click();
  await expect(fields).toHaveCount(0);
  await expect(reason).toHaveCount(0);
});

test("a valid sibling edit keeps another entry's error until reset", async ({ page }) => {
  await openTerminalSettings(page);
  await addFeature(page, "-calt");
  await addFeature(page, "-liga");
  const fields = page.getByRole("textbox", { name: "font-feature", exact: true });
  const reason = page.getByText("expects features like -calt or ss01", { exact: true });
  await fields.nth(1).fill("!!!");
  await fields.nth(1).press("Enter");
  await expect(reason).toBeVisible();
  await fields.first().fill("ss01");
  await fields.first().press("Enter");
  await expect(page.getByRole("button", { name: "Remove ss01" })).toBeVisible();
  await expect(reason).toBeVisible();
  await page.getByRole("button", { name: "Reset font-feature", exact: true }).click();
  await expect(fields).toHaveCount(0);
  await expect(reason).toHaveCount(0);
});

test("a color commit keeps focus and reset discards an invalid draft", async ({ page }) => {
  await openTerminalSettings(page);
  const color = page.getByRole("textbox", { name: "background", exact: true });
  await color.fill("#d0d0d0");
  await color.press("Enter");
  const reset = page.getByRole("button", { name: "Reset background", exact: true });
  await expect(reset).toBeVisible();
  await expect(color).toBeFocused();
  await color.fill("not a color");
  await color.press("Enter");
  await expect(color).toHaveAttribute("aria-invalid", "true");
  await reset.click();
  await expect(color).toHaveValue("");
  await expect(color).not.toHaveAttribute("aria-invalid", "true");
});
