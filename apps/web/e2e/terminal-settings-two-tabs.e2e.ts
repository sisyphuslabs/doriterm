import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block" });

async function terminalSettings(page: Page): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Terminal");
  await expect(page.getByRole("button", { name: "Increase font-size" })).toBeEnabled();
}

const bar = (on: Page) =>
  on.getByLabel("cursor-style", { exact: true }).getByRole("button", { name: "bar", exact: true });

test("terminal settings changed in two open tabs are both kept", async ({ page, context }) => {
  await terminalSettings(page);
  const other = await context.newPage();
  await terminalSettings(other);

  await bar(page).click();
  await expect(bar(page)).toHaveAttribute("aria-pressed", "true");
  await other.getByRole("button", { name: "Increase font-size" }).click();
  // The other tab takes this one's choice along with its own change.
  await expect(bar(other)).toHaveAttribute("aria-pressed", "true");

  await terminalSettings(page);
  await expect(bar(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Reset font-size" })).toBeVisible();
});
