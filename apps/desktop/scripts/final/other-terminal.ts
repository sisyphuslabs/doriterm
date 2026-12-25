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

/** Opens a terminal there and waits for its shell; answers at which press of "New space" it came. */
export async function shellThere(opened: Opened, other: Other): Promise<number> {
  const { page } = opened;
  // A window under 1,024 pixels, as on GitHub's Windows, shows the sidebar as a strip of icons without the computers. Opened,
  // it slides in, and it can close again while the page is still being set up: each look starts from what is there.
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  const row = page.getByRole("button", { name: new RegExp(`^${other.name}\\b`) }).filter({ hasText: "connected" });
  const shown = page.locator(`[data-terminal^="${other.name}/"]:visible`).first();
  const steps: string[] = [];
  let presses = 0;
  await until(`a terminal on ${other.name}`, 150_000, async () => {
    if (await expand.isVisible()) {
      steps.push("opened the sidebar");
      await expand.click({ timeout: 3_000 }).catch(() => steps.push("the sidebar's button could not be pressed"));
    }
    if (!(await came("the row", 5_000, () => row.isVisible()))) {
      steps.push("no row that says connected");
      return false;
    }
    const add = page.getByRole("button", { name: `New space on ${other.name}` });
    // Without force: Playwright then waits until the button stands still and nothing lies over it. With it a press came down
    // beside the button while the sidebar was sliding in.
    const pressed = await add.click({ timeout: 10_000 }).then(
      () => true,
      () => false,
    );
    if (pressed) presses += 1;
    steps.push(pressed ? "pressed New space" : "New space could not be pressed");
    return pressed && (await came("the terminal", 15_000, () => shown.isVisible()));
  }).catch((error: unknown) => {
    throw new Error(`${String(error)}: ${steps.slice(-6).join(", ")}`);
  });
  // The opened sidebar lies over the terminal and keeps every press from it.
  const over = page.getByRole("button", { name: "Close sidebar" });
  if (await over.isVisible()) await over.click();
  await over.waitFor({ state: "hidden", timeout: 10_000 });
  await until("its prompt", 60_000, async () => /[>$%#]\s*$/.test((await shown.innerText()).trimEnd()));
  return presses;
}

/** Opens a terminal there, with a program in it that writes down what it is given; answers the file, and the press it took. */
export async function recordThere(
  opened: Opened,
  other: Other,
): Promise<{ readonly file: string; readonly presses: number }> {
  const { page } = opened;
  const presses = await shellThere(opened, other);
  const shown = page.locator(`[data-terminal^="${other.name}/"]:visible`).first();
  const file = join(opened.folder, "received");
  await shown.getByRole("textbox").focus();
  // Forward slashes: PowerShell takes them too, and no shell reads them as an escape.
  const words = [process.execPath, join(import.meta.dirname, "recorder.ts"), file].join(" ").replaceAll("\\", "/");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await until("the recorder", 60_000, () => existsSync(file));
  await Bun.sleep(1_500);
  return { file, presses };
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
