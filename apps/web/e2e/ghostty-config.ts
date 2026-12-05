import type { Page } from "@playwright/test";
import { pickFile } from "./file-input.ts";
import { expect } from "./fixtures.ts";

/** Imports `text` as a Ghostty config through Settings > Terminal, as a person does, and closes Settings. */
export async function importConfig(page: Page, text: string): Promise<void> {
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Terminal" }).click();
  await pickFile(page, "Import Ghostty config…", "config", text);
  const preview = page.getByRole("dialog", { name: "Import this Ghostty config?" });
  await preview.getByRole("button", { name: "Import", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await page.getByRole("button", { name: "Close settings" }).first().click();
}
