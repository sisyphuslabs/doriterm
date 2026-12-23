/** What the two proofs of #5093 share: an app that updates from the feed on this computer, and what a person sees of it. */
import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attach, PROMPT, WINDOWS } from "../perf/app-session.ts";
import { launchTiming, startApp } from "../perf/launch-timing.ts";
import { localFeed, type LocalFeed } from "./local-feed.ts";
import { reason, say } from "./terminal.ts";

// These proofs delete the app's settings and its keychain entry on the machine they run on.
if (process.env["GITHUB_ACTIONS"] !== "true") throw new Error("the proofs of #5093 run only on a GitHub runner");

export const [OLD, NEXT] = ["9.0.1", "9.0.2"];
export const SHOTS = "shots";
mkdirSync(SHOTS, { recursive: true });

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Whether `holds` became true within `ms`. */
export async function within(ms: number, holds: () => boolean): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!holds()) {
    if (Date.now() > deadline) return false;
    // oxlint-disable-next-line no-await-in-loop -- the app works outside this process; its state is read again
    await sleep(250);
  }
  return true;
}
/** A step that has to come true before the case can prove anything. */
export async function need(what: string, ms: number, holds: () => boolean): Promise<void> {
  if (!(await within(ms, holds))) throw new Error(`MISSED: ${what} did not happen in ${ms / 1000} s`);
}

export const feedFor = (image: string): Promise<LocalFeed> =>
  localFeed(
    image,
    NEXT,
    createHash("sha256").update(readFileSync(image)).digest("hex"),
    mkdtempSync(join(tmpdir(), "proof-feed-")),
  );

export interface Opened {
  readonly page: Page;
  /** What the app has printed so far: electron-updater's lines and the update watch's. */
  readonly printed: (text: RegExp) => boolean;
  readonly lines: (text: RegExp) => string[];
  readonly quit: () => Promise<void>;
}

/** Starts the app with updates on and waits until it offers the newer version. */
export async function openOffering(exe: string, feed: LocalFeed): Promise<Opened> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const flags = WINDOWS ? ["--enable-logging=stderr"] : [];
  const running = await startApp(exe, [...flags, ...feed.args], { ...env, DORITERM_UPDATES: "on" });
  await launchTiming(running, PROMPT, true);
  const { browser, page } = await attach(running);
  const consent = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await page.addLocatorHandler(consent, (choice) => choice.getByRole("button", { name: "Decline all" }).click());
  const lines = (text: RegExp): string[] => running.log.filter((line) => text.test(line));
  const opened: Opened = {
    page,
    lines,
    printed: (text) => lines(text).length > 0,
    quit: async () => {
      const session = await browser.newBrowserCDPSession();
      await session.send("Browser.close").catch(() => undefined);
    },
  };
  await page
    .getByText(`Doriterm ${NEXT} is ready`)
    .first()
    .waitFor({ timeout: 180_000 })
    .catch((error: unknown) => {
      throw new Error(
        `MISSED: no offer (${reason(error)}); asked ${feed.asked.join(" ")}; refused ${[...new Set(feed.refused)].join(" ")}; ${lines(
          /update/i,
        )
          .slice(-5)
          .join(" / ")}`,
      );
    });
  return opened;
}

export const press = (page: Page): Promise<void> =>
  page.getByRole("button", { name: "Restart to update" }).first().click({ timeout: 15_000 });

/** The same button in Settings, where it stays after the message has gone. */
export async function pressInSettings(page: Page): Promise<void> {
  await page.goto(new URL("/settings", page.url()).href);
  await press(page);
}

/** What the app says about a refused update, or null when nothing came or the app closed first. */
export async function told(page: Page, ms = 20_000): Promise<string | null> {
  try {
    await page.getByText(`Doriterm ${NEXT} could not be installed`).first().waitFor({ timeout: ms });
    return await page.getByText("Doriterm keeps running on this version").first().textContent({ timeout: 5_000 });
  } catch {
    return null;
  }
}

export const shoot = (page: Page, name: string): Promise<unknown> =>
  page.screenshot({ path: join(SHOTS, `${name}.png`), timeout: 10_000 }).catch(() => undefined);

const results: string[] = [];
function result(line: string): void {
  results.push(line);
  say(`RESULT ${line}`);
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary !== undefined) appendFileSync(summary, `- ${line}\n`);
}
/** Only written down: it cannot fail, because we do not know what is right. */
export const record = (name: string, seen: string): void => result(`RECORDED ${name} | ${seen}`);

/** Runs one case; `run` answers what was seen and what of it is wrong. A failed one does not stop the next. */
export async function proofCase(
  name: string,
  run: () => Promise<{ readonly seen: string; readonly wrong: readonly (string | false)[] }>,
): Promise<void> {
  say(`== ${name}`);
  try {
    const { seen, wrong } = await run();
    const problems = wrong.filter((problem) => problem !== false);
    result(
      `${problems.length === 0 ? "PASS" : "FAILED"} ${name} | ${seen}${problems.length === 0 ? "" : ` | WRONG: ${problems.join("; ")}`}`,
    );
  } catch (error) {
    result(`FAILED ${name} | ${String(error).replaceAll("\n", " ").slice(0, 900)}`);
  }
}
export function finish(): never {
  process.exit(results.some((line) => line.startsWith("FAILED")) ? 1 : 0);
}
