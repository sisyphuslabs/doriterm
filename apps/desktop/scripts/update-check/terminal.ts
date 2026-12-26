/** What the checks of an installed app share: starting it, and running a command in the terminal it shows. */
import type { Page } from "@playwright/test";
import { attach, PROMPT, WINDOWS } from "../perf/app-session.ts";
import { launchTiming, type RunningApp, startApp } from "../perf/launch-timing.ts";

export const say = (line: string): void => console.log(`${new Date().toISOString().slice(11, 19)}Z ${line}`);
export const reason = (error: unknown): string => String(error).split("\n")[0] ?? "";

let started: RunningApp | undefined;
/** What the app started last wrote about updates, to name the cause when none is offered. */
export const updateLines = (): string =>
  (started?.log ?? []).filter((line) => /update/i.test(line)).join(" | ") || "nothing";

/** Starts the app and attaches once its page has loaded: attached earlier, Playwright waits forever (#13). */
export async function openApp(exe: string, args: readonly string[] = []): Promise<Page> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const running = await startApp(exe, [...(WINDOWS ? ["--enable-logging=stderr"] : []), ...args], env);
  started = running;
  await launchTiming(running, PROMPT, true);
  const { page } = await attach(running);
  const consent = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await page.addLocatorHandler(consent, (choice) => choice.getByRole("button", { name: "Decline all" }).click());
  return page;
}

/** Types `command` at the focused terminal's `prompt` and waits for `answer`, which the command's echo must not match. */
export async function runCommand(page: Page, prompt: RegExp, command: string, answer: string): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const rows = async (): Promise<string> => (await pane.locator(".term-row").allTextContents()).join("\n").trimEnd();
  await pane.getByRole("textbox").focus({ timeout: 60_000 });
  await page
    .waitForFunction(
      (source) =>
        new RegExp(source).test(
          Array.from(document.querySelectorAll("[data-focused='true'] .term-row"), (row) => row.textContent ?? "")
            .join("\n")
            .trimEnd(),
        ),
      prompt.source,
      { timeout: 60_000, polling: 100 },
    )
    .catch(async (error: unknown) => {
      throw new Error(`no prompt; the terminal shows ${JSON.stringify(await rows())}`, { cause: error });
    });
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await pane
    .getByText(answer)
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(async (error: unknown) => {
      throw new Error(`the command did not run; the terminal shows ${JSON.stringify(await rows())}`, { cause: error });
    });
}
