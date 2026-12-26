import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const field = (page: Page) =>
  page.getByRole("group", { name: "Input card", exact: true }).getByLabel("Type into the terminal");

/**
 * Starts a program that reads `bytes` raw bytes and reports them, with ESC as @, CR as ^ and LF as |, so the order of a
 * paste's markers, its lines and the Return that follows reads as text. `bracketed` turns bracketed paste on first.
 * READY and GOT are printed through %s, so the echoed command line, which the terminal shows too, never contains them: a
 * check for GOT: then sees only what the program printed.
 */
async function startReader(page: Page, terminal: Locator, bytes: number, bracketed: boolean): Promise<void> {
  const mode = bracketed ? "h" : "l";
  await page.keyboard.type(
    `printf '\\033[?2004${mode}'; stty raw -echo; printf 'R%sY\\r\\n' EAD; ` +
      `v=$(dd bs=1 count=${bytes} 2>/dev/null); stty sane; printf '\\033[?2004l'; ` +
      `printf '%s:%s\\n' GOT "$(printf '%s' "$v" | tr '\\033\\r\\n' '@^|')"\r`,
  );
  await expect(terminal).toContainText("READY", { timeout: 15_000 });
}

/** Opens the input card and writes a two-line draft in it: Enter in the field starts a line (#2766). */
async function writeTwoLines(page: Page, first: string, second: string): Promise<void> {
  await key(page, "Type in a field").click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(first);
  await page.keyboard.press("Enter");
  await page.keyboard.type(second);
  await expect(field(page)).toHaveValue(`${first}\n${second}`);
}

// #2773: Send wrote a multi-line draft as raw lines, so a shell ran each line and an agent took each one as Enter.
test("a program in bracketed paste gets a two-line draft as one paste, then Return", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  // ESC[200~ (6) one (3) LF (1) two (3) ESC[201~ (6) CR (1)
  await startReader(page, terminal, 20, true);
  await writeTwoLines(page, "one", "two");
  await key(page, "Send").click();
  await expect(terminal).toContainText("GOT:@[200~one|two@[201~^", { timeout: 15_000 });
  // No dialog in bracketed paste: the card's field keeps the focus, so the keyboard stays up.
  await expect(field(page)).toBeFocused();
});

test("without bracketed paste, Return waits for paste protection's Paste and follows the lines", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  // one (3) LF (1) two (3) CR (1)
  await startReader(page, terminal, 8, false);
  await writeTwoLines(page, "one", "two");
  await key(page, "Send").click();
  const dialog = page.getByRole("dialog", { name: "Paste 2 lines?" });
  await expect(dialog).toBeVisible();
  // Nothing, not even the Return, reaches the program while the person decides.
  await page.waitForTimeout(500);
  await expect(terminal).not.toContainText("GOT:");
  await dialog.getByRole("button", { name: "Paste" }).click();
  await expect(terminal).toContainText("GOT:one|two^", { timeout: 15_000 });
  // After the dialog's Paste the focus goes back to the card's field, as after a Send with no dialog (#2773).
  await expect(field(page)).toBeFocused();
});

test("a cancelled paste sends neither the draft nor its Return", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  // seven (5) CR (1)
  await startReader(page, terminal, 6, false);
  await writeTwoLines(page, "one", "two");
  await key(page, "Send").click();
  const dialog = page.getByRole("dialog", { name: "Paste 2 lines?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  // The card stays open with its draft spent; the next line sent from it is the first input the program sees.
  await field(page).click();
  await expect(field(page)).toHaveValue("");
  await page.keyboard.type("seven");
  await key(page, "Send").click();
  await expect(terminal).toContainText("GOT:seven^", { timeout: 15_000 });
});
