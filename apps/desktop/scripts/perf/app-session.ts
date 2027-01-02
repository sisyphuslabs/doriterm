/**
 * One build of the app under test (a label: `a1`, `a2` for A/A, `base` and `cand` for A/B) with a state of its own
 * that lasts across rounds and scales: its Electron profile, its hc session and a shell set up to print a known
 * prompt. The first launch on that state is the seed (Use this computer, one terminal that prints a sample of text);
 * every measured launch after it is a returning user's cold launch, whose restored terminal shows that prompt.
 */
import { chromium, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Core, corePids, liveTerminals } from "./core-rpc.ts";
import { cdpSocket, launchTiming, type RunningApp, startApp } from "./launch-timing.ts";
import { endProcesses, treePids } from "./process-memory.ts";

export const WINDOWS = process.platform === "win32";
/**
 * A shell waiting for input: the screen's text ends in a prompt (`dori>` from the wrapper below, cmd's `C:\\...>`,
 * PowerShell's `PS ...>`, bash's `$`), only padding after it. The core does not pass PS1 or PROMPT through, so the
 * prompt's wording cannot be relied on.
 */
export const PROMPT = /[>$]\s*$/;
export const SHELL_ARGV = WINDOWS ? ["cmd.exe", "/d", "/k"] : ["bash", "--noprofile", "--norc", "-i"];

const SAMPLE = [
  "\u001b[1mDoriterm W1 text sample\u001b[0m  0O 1lI| {}[]() => != <= -> ~ @#$%&",
  "\u001b[32mINFO\u001b[0m \u001b[33mWARN\u001b[0m \u001b[31mERROR\u001b[0m \u001b[36mcyan\u001b[0m \u001b[2mdim\u001b[0m \u001b[3mitalic\u001b[0m",
  "\ud55c\uae00 \ud130\ubbf8\ub110 \uc0d8\ud50c  \u65e5\u672c\u8a9e  \u250c\u2500\u252c\u2500\u2510 \u2502a\u2502b\u2502 \u2514\u2500\u2534\u2500\u2518 \u2588\u2593\u2592\u2591 \u2192 \u2713",
  "The quick brown fox jumps over the lazy dog. 1234567890",
].join("\r\n");

export interface Label {
  readonly label: string;
  readonly exe: string;
  readonly dir: string;
  readonly core: Core;
  readonly env: Record<string, string>;
}

export function labelState(label: string, exe: string, stateRoot: string, hc: string): Label {
  const dir = join(stateRoot, label);
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  // A new HOME still shares the runtime socket of a core with the same session. Keep
  // its name with the profile so only later launches of this state reuse its terminals.
  const sessionFile = join(dir, "core-session");
  if (!existsSync(sessionFile)) writeFileSync(sessionFile, `w1-${randomUUID().slice(0, 18)}`, { flag: "wx" });
  const session = readFileSync(sessionFile, "utf8");
  const base = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const env: Record<string, string> = {
    ...base,
    HC_BIN: hc,
    HC_SESSION: session,
    PROMPT: "dori$G",
    PS1: "dori> ",
  };
  // An explicit socket takes precedence over the session name.
  delete env["HC_SOCKET"];
  if (!WINDOWS) {
    writeFileSync(join(home, "clean-shell"), "#!/bin/sh\nPS1='dori> ' exec /bin/bash --noprofile --norc -i\n", {
      mode: 0o755,
    });
    Object.assign(env, { SHELL: "clean-shell", PATH: `${home}:${env["PATH"] ?? ""}`, HOME: home });
  }
  writeFileSync(join(dir, "sample.txt"), `${SAMPLE}\r\n`);
  return { label, exe, dir, env, core: { hc, session, env } };
}

export function appArgs(label: Label, scale: number, forceScale: boolean): string[] {
  const args = [`--user-data-dir=${join(label.dir, "profile")}`];
  if (forceScale) args.push(`--force-device-scale-factor=${scale}`);
  // Linux runs under Xvfb, with no GPU: as e2e/launch.ts does, so GL bring-up does not hold the first frame (#80).
  if (!WINDOWS) args.push("--no-sandbox", "--disable-gpu");
  return args;
}

export async function attach(app: RunningApp): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.connectOverCDP(app.browserWs);
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().startsWith("app://"));
  if (page === undefined) throw new Error("no app:// page to attach to");
  return { browser, page };
}

/** Quits through CDP, then ends whatever of the app's tree is left (a hidden app kept for background work, its host). */
/** `keep`: the label's core and holders, which outlive the app by design and hold the terminal the next launch restores. */
export async function quit(app: RunningApp, browser: Browser | undefined, keep: readonly number[]): Promise<void> {
  const pid = app.child.pid;
  const tree = pid === undefined ? [] : treePids(pid, keep);
  await browser?.close().catch(() => undefined);
  const exited = new Promise<void>((resolve) => {
    if (app.child.exitCode !== null) resolve();
    else app.child.once("exit", () => resolve());
  });
  try {
    const cdp = await cdpSocket(app.browserWs);
    void cdp.send("Browser.close");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    cdp.close();
  } catch {
    // The browser endpoint is already gone with the app.
  }
  endProcesses(tree);
}

async function pressNewTab(page: Page): Promise<void> {
  const button = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await button.click({ timeout: 60_000 });
  if ((await button.getAttribute("aria-haspopup")) === "menu") {
    await page.getByRole("menuitem", { name: /^Terminal/ }).click();
  }
}

let samples = 0;

/**
 * Clears the focused terminal and prints the text sample in it, so every screenshot shows the same text whatever the
 * earlier phases (typing, the 15-terminal layout, a resize) left on screen. Resolves once a marker printed after the
 * sample is on screen; the marker is split in the typed command, so the command's own echo cannot match it.
 */
export async function showSample(page: Page, label: Label): Promise<void> {
  samples += 1;
  const mark = `w1-sample-${samples}`;
  const sample = join(label.dir, "sample.txt");
  const terminal = page.locator("[data-focused='true'] [data-terminal]");
  await terminal.getByRole("textbox").focus({ timeout: 30_000 });
  // The app's own shell on Windows is PowerShell: in it `&` would start a background job. The leading space is there
  // for the first key after the focus moves, which the terminal can drop; both shells ignore it.
  await page.keyboard.type(
    WINDOWS
      ? ` Clear-Host; Get-Content -Raw -Encoding utf8 '${sample}'; 'w1-sample-' + '${samples}'`
      : ` clear; cat '${sample}'; echo w1-sample-''${samples}`,
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (wanted) =>
      Array.from(document.querySelectorAll("[data-focused='true'] [data-terminal] .term-row"), (row) => row.textContent)
        .join("")
        .includes(wanted),
    mark,
    { polling: 50, timeout: 30_000 },
  );
}

/** First run on this label's state: Use this computer, one terminal, the sample printed in it. */
export async function seed(label: Label, scale: number, forceScale: boolean): Promise<void> {
  const marker = join(label.dir, "seeded");
  if (existsSync(marker)) return;
  // The core starts here, from a CLI call that exits, so it is never a process of the app's tree.
  corePids(label.core);
  const app = await startApp(label.exe, appArgs(label, scale, forceScale), label.env);
  let browser: Browser | undefined;
  try {
    // Attached before the first navigation has committed, a CDP session waits forever (#13).
    await launchTiming(app, PROMPT, true);
    const attached = await attach(app);
    browser = attached.browser;
    const { page } = attached;
    // A fresh profile is a first run: with telemetry on by default (#3652) the app asks the first-run telemetry choice
    // over the window, in a chunk of its own that can mount before or after the start screen. Answered whenever it
    // shows, as a user would; the answer is kept in the profile, so later launches of this label never see it.
    const consent = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
    await page.addLocatorHandler(consent, (choice) => choice.getByRole("button", { name: "Decline all" }).click(), {
      times: 1,
    });
    // Which screen this is shows only after "Starting Doriterm", and the question may cover it: it hides the page from
    // getByRole, not its buttons. The workspace's own buttons are there before it can take a press, so wait until it is
    // ready.
    const use = page.getByRole("button", { name: "Use this computer", includeHidden: true });
    const ready = page.locator(":root[data-ready]");
    await use.or(ready).first().waitFor({ timeout: 60_000 });
    if (await use.isVisible()) await use.click();
    await ready.waitFor({ timeout: 60_000 });
    await pressNewTab(page);
    const terminal = page.locator("[data-focused='true'] [data-terminal]");
    await terminal.getByRole("textbox").focus({ timeout: 60_000 });
    await page
      .waitForFunction(
        (source) =>
          new RegExp(source).test(
            Array.from(
              document.querySelectorAll("[data-focused='true'] [data-terminal] .term-row"),
              (row) => row.textContent ?? "",
            )
              .join("\n")
              .trimEnd(),
          ),
        PROMPT.source,
        { timeout: 60_000, polling: 100 },
      )
      .catch(async (error: unknown) => {
        const shown = await terminal
          .locator(".term-row")
          .allTextContents()
          .catch(() => []);
        throw new Error(
          `no prompt matching ${PROMPT.source}; the terminal shows ${JSON.stringify(shown.join("\n").trimEnd())}`,
          {
            cause: error,
          },
        );
      });
    await showSample(page, label);
    if (liveTerminals(label.core).length === 0) throw new Error("the seed left no live terminal in the core");
    writeFileSync(marker, new Date().toISOString());
  } finally {
    await quit(app, browser, corePids(label.core));
  }
}
