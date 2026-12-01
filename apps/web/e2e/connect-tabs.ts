import type { Locator } from "@playwright/test";
import { expect } from "./fixtures.ts";

/**
 * Switches Connect a device to another tab once the sheet has stopped growing. It opens on Phone or browser, which
 * shows "Opening an invite..." from its first render and grows when the invite (or why there is none) arrives; on a phone
 * the sheet is anchored to the bottom edge, so its tabs rise with it, and a tab pressed as the invite lands is let go
 * of somewhere else and never switches (#3265).
 */
export async function switchConnectTab(dialog: Locator, tab: "Computer" | "AI agent"): Promise<void> {
  const button = dialog.getByRole("button", { name: tab, exact: true });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText("Opening an invite")).toHaveCount(0, { timeout: 30_000 });
  await button.click();
}
