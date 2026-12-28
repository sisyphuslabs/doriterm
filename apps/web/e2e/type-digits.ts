import { expect, type Locator } from "@playwright/test";

/** The owner types the digits a new machine shows into the dialog that shows its invite. */
export const typeDigitsIn =
  (dialog: Locator) =>
  async (digits: string): Promise<void> => {
    const field = dialog.getByLabel("Six digits shown on your new machine");
    await expect(field).toBeVisible({ timeout: 30_000 });
    await expect(dialog).not.toContainText(digits);
    await field.fill(digits);
    await dialog.getByRole("button", { name: "Let it in" }).click();
  };
