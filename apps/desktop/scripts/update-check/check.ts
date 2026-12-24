#!/usr/bin/env bun
/**
 * Updates an installed Doriterm from inside the app, as a person does, then starts the new version `RESTARTS` times.
 * .github/workflows/update-check.yml installs a release first and runs this with:
 *
 *   KIND=nsis|appimage|deb OLD=0.1.135 NEW=0.1.136 bun scripts/update-check/check.ts <installed app>
 *
 * With the new release installed there is nothing to update, and the first start is a new user's. That case needs a clean
 * machine of its own: a "Use this computer" that failed in the old release can leave herdr-core behind, and every later
 * start then passes in a release whose own first start fails (#4744).
 *
 * (an AppImage also needs OLD_SHA256 and NEW_SHA256). Every start of the new version must open this computer's own
 * terminal through "Use this computer" and run a command in it: an app that only starts is not an app that works
 * (#4744). Each start counts by itself, and one failure makes the check red.
 */
import type { Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { PROMPT, WINDOWS } from "../perf/app-session.ts";
import { installedApp, type Kind } from "./installed-app.ts";
import { openApp, reason, runCommand, say } from "./terminal.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
};
const kinds: readonly Kind[] = ["nsis", "appimage", "deb"];
const kind = kinds.find((known) => known === process.env["KIND"]);
if (kind === undefined) throw new Error(`KIND is one of ${kinds.join(", ")}`);
const [old, next] = [need("OLD"), need("NEW")];
const restarts = Number(process.env["RESTARTS"] ?? "5");
const app = installedApp(
  kind,
  process.argv[2] ?? "",
  kind === "appimage"
    ? [
        { version: old, sha256: need("OLD_SHA256") },
        { version: next, sha256: need("NEW_SHA256") },
      ]
    : [],
);
mkdirSync("shots", { recursive: true });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: string, ms: number, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + ms;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in ${ms / 1000} s`);
    // oxlint-disable-next-line no-await-in-loop -- the installer works outside this process; its result is read again
    await sleep(1000);
  }
}

/** Opens this computer's terminal from whatever the app shows, and runs a command whose answer its echo cannot match. */
async function useThisComputer(page: Page): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  // The first-run choice can open over the page between two looks. It hides the page from `getByRole`, not its buttons.
  const button = (name: string) => page.getByRole("button", { name, includeHidden: true });
  const use = button("Use this computer");
  const newTerminal = button("New terminal").first();
  const refused = page.locator("[data-hc-install-error], [data-host-start-code]").first();
  await pane.or(use).or(newTerminal).first().waitFor({ timeout: 90_000 });
  if (await use.isVisible()) {
    await use.click();
    await pane.or(newTerminal).or(refused).first().waitFor({ timeout: 240_000 });
    if (await refused.isVisible()) {
      throw new Error(
        `"Use this computer" failed: ${(await page.getByRole("alert").first().innerText()).replaceAll(/\s+/g, " ")}`,
      );
    }
  }
  if (!(await pane.isVisible())) await newTerminal.click({ timeout: 60_000 });
  await runCommand(page, PROMPT, WINDOWS ? " cls; echo ok-$(40+2)" : " clear; echo ok-$((40+2))", "ok-42");
}

/** What the page shows, written down each time it changes; it only reads, so the check runs as before. */
function film(page: Page, start: number): () => Promise<void> {
  const began = Date.now();
  let on = true;
  let last = "";
  const reel = (async () => {
    while (on) {
      const now = await page
        .evaluate(() => {
          const dialog = document.querySelector('[role="alertdialog"]');
          const buttons = [...document.querySelectorAll("button")].map((b) => (b.textContent ?? "").trim() || (b.getAttribute("aria-label") ?? ""));
          const named = buttons.filter((b) => /^(Use this computer|New terminal|Try now|Retry|Decline all)$/.test(b));
          const text = (dialog?.textContent ?? "").replace(/\s+/g, " ").slice(0, 60);
          return (dialog === null ? "no dialog" : "DIALOG " + text) + " | buttons " + [...new Set(named)].join(", ") + " | terminals " + document.querySelectorAll("[data-terminal]").length;
        })
        .catch(() => "page not readable");
      if (now !== last) say(`FILM ${start} +${Date.now() - began} ms ${now}`);
      last = now;
      await sleep(25);
    }
  })();
  return async () => {
    on = false;
    await reel;
  };
}

/** After a failed start: does a person get the terminal once the question on top is answered? */
async function afterwards(page: Page, start: number): Promise<void> {
  try {
    const decline = page.getByRole("button", { name: "Decline all" });
    const asked = await decline.isVisible();
    if (asked) await decline.click({ timeout: 10_000 });
    await useThisComputer(page);
    say(`AFTERWARDS ${start} question on top ${asked}: the terminal is fine`);
  } catch (error) {
    say(`AFTERWARDS ${start} NOT FINE: ${reason(error)}`);
  }
}

/** From the old release to the new one through the app's own banner. */
async function update(): Promise<void> {
  const first = await openApp(app.exe());
  // The old release is history: what it cannot do is said, and the new one is judged below.
  await useThisComputer(first).then(
    () => say(`${old}: this computer's terminal works`),
    (error: unknown) => say(`${old}: no terminal of this computer: ${reason(error)}`),
  );
  const banner = first.locator('[data-slot="update-banner"]');
  await banner.getByText(`Doriterm ${next} is ready`).waitFor({ timeout: 300_000 });
  const before = app.mainPids();
  await banner.getByRole("button", { name: "Restart to update" }).click();
  // The installer takes about 10 minutes on GitHub's Windows on ARM machines.
  await until(
    `the update to ${next}`,
    900_000,
    () => app.mainPids().every((pid) => !before.includes(pid)) && app.version() === next,
  );
  await until("the restart after the update", 120_000, () => app.mainPids().length > 0);
  await sleep(8000);
  if (app.mainPids().length === 0) throw new Error("the updated app did not stay up");
  say(`UPDATE ${old} to ${next} PASS: installed, and the app came back by itself`);
}

const found = app.version();
if (found === old) await update();
else if (found === next) say(`${next} is installed on a clean machine: its first start is a new user's`);
else throw new Error(`expected ${old} or ${next} installed, found ${found}`);

let failed = 0;
for (let start = 1; start <= restarts; start++) {
  for (const pid of app.mainPids()) process.kill(pid);
  // oxlint-disable-next-line no-await-in-loop -- the starts are one after the other: each finds what the last one left
  await until("the end of the app", 30_000, () => app.mainPids().length === 0);
  try {
    // oxlint-disable-next-line no-await-in-loop -- as above
    const page = await openApp(app.exe());
    // oxlint-disable-next-line no-await-in-loop -- as above
    const stopFilm = film(page, start);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await useThisComputer(page)
      .catch(async (error: unknown) => {
        await page.screenshot({ path: `shots/start-${start}-failed.png` });
        await afterwards(page, start);
        throw error;
      })
      .finally(async () => {
        await stopFilm();
        await page.screenshot({ path: `shots/start-${start}.png` });
      });
    say(`START ${start}/${restarts} PASS: a command ran in this computer's terminal`);
  } catch (error) {
    failed += 1;
    say(`START ${start}/${restarts} FAIL: ${reason(error)}`);
  }
}
say(`RESULT ${restarts - failed} of ${restarts} starts passed`);
process.exit(failed === 0 ? 0 : 1);