/** A terminal on the other computer, as a person has it on the page: opened, typed in, and in use again after a break. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { terminalOf, until } from "./fault.ts";
import { came, textIn } from "./hands.ts";
import type { Other } from "./other-computer.ts";
import type { Opened } from "./places.ts";

const NOTICES = "[data-unsent-input], [data-held-input]";

/** What the page says about input that was not sent, or came late. */
export const told = ({ page }: Opened): Promise<string> =>
  page.evaluate(
    (found) =>
      [...document.querySelectorAll<HTMLElement>(found)]
        .filter((item) => item.getClientRects().length > 0)
        .map((item) => `${item.innerText} | ${item.title}`.replaceAll(/\s+/g, " ").trim())
        .join(" ++ "),
    NOTICES,
  );

/** Opens a terminal there and waits for its shell. */
export async function shellThere(opened: Opened, other: Other): Promise<void> {
  const { page } = opened;
  // A window under 1,024 pixels, as on GitHub's Windows, shows the sidebar as a strip of icons without the computers.
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  if (await expand.isVisible()) await expand.click();
  const row = page.getByRole("button", { name: new RegExp(`^${other.name}\\b`) });
  await row.filter({ hasText: "connected" }).waitFor({ timeout: 90_000 });
  // The sidebar slides in over the strip: a press on what still moves goes beside it. This waits, and presses nothing.
  await row.click({ trial: true, timeout: 30_000 });
  await page.getByRole("button", { name: `New space on ${other.name}` }).click({ force: true });
  const shown = page.locator(`[data-terminal^="${other.name}/"]:visible`).first();
  await shown.waitFor({ timeout: 60_000 });
  await until("its prompt", 60_000, async () => /[>$%#]\s*$/.test((await shown.innerText()).trimEnd()));
}

/** Opens a terminal there, with a program in it that writes down what it is given; answers the file. */
export async function recordThere(opened: Opened, other: Other): Promise<string> {
  const { page } = opened;
  await shellThere(opened, other);
  const shown = page.locator(`[data-terminal^="${other.name}/"]:visible`).first();
  const file = join(opened.folder, "received");
  await shown.getByRole("textbox").focus();
  // Forward slashes: PowerShell takes them too, and no shell reads them as an escape.
  const words = [process.execPath, join(import.meta.dirname, "recorder.ts"), file].join(" ").replaceAll("\\", "/");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await until("the recorder", 60_000, () => existsSync(file));
  await Bun.sleep(1_500);
  return file;
}

/** Answers a held terminal and closes an old note. */
export async function answer({ page }: Opened): Promise<void> {
  const field = terminalOf(page).getByRole("textbox");
  await field.focus({ timeout: 5_000 });
  if ((await page.locator("[data-held-input]").count()) > 0) await page.keyboard.press("F8");
  const close = page.locator("[data-unsent-input] button").last();
  if (await close.isVisible().catch(() => false)) await close.click({ timeout: 2_000 }).catch(() => undefined);
  await field.focus({ timeout: 5_000 });
}

/** Whether a digit arrives again within a minute, as a person tries who wants to go on. */
export async function inUseAgain(opened: Opened, file: string): Promise<boolean> {
  const before = textIn(file).length;
  const again = await came("a digit arrives", 60_000, async () => {
    await answer(opened).catch(() => undefined);
    await opened.page.keyboard.press("0");
    await Bun.sleep(1_000);
    return textIn(file).length > before;
  });
  await Bun.sleep(2_000);
  await answer(opened).catch(() => undefined);
  return again;
}
