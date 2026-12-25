/** What a person does on the page, and what the program behind it was given. */
import type { Locator, Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { until } from "./fault.ts";

export const came = (what: string, ms: number, holds: () => boolean | Promise<boolean>): Promise<boolean> =>
  until(what, ms, holds).then(
    () => true,
    () => false,
  );
export const textIn = (file: string): string => (existsSync(file) ? readFileSync(file, "latin1") : "");
export const focus = (terminal: Locator): Promise<void> => terminal.getByRole("textbox").focus({ timeout: 5_000 });
export const paste = (terminal: Locator, text: string): Promise<void> =>
  terminal.getByRole("textbox").evaluate((field, given) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", given);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, text);

export async function secondTab(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  const count = await tabs.count();
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .getByRole("menuitem", { name: /^Terminal/ })
    .first()
    .click({ timeout: 10_000 });
  await until("the next tab", 20_000, async () => (await tabs.count()) === count + 1);
  const shown = page.locator("[data-terminal]:visible").last();
  await until("its prompt", 30_000, async () => /[$#]\s*$/.test((await shown.innerText()).trimEnd()));
  await focus(shown);
  return shown;
}
