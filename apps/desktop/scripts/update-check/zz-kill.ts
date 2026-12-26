#!/usr/bin/env bun
/* oxlint-disable no-await-in-loop -- one start after the other: each finds what the last one left */
// Temporary, never merged (#4554): the published app is ended by force and started again at once.
import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { openApp, reason, runCommand } from "./terminal.ts";

const exe = process.argv[2] ?? "";
const label = `${process.env["RUNNER_LABEL"]} | ${process.env["VERSION"]}`;
const WIN = process.platform === "win32";
const PROMPT = /[>$%#]\s*$/;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const say = (...parts: (string | number)[]): void => console.log(["KILL", label, ...parts].join(" | "));

function pids(which: "app" | "host"): number[] {
  if (WIN) {
    const name = which === "app" ? "Doriterm.exe" : "doriface-host.exe";
    const filter = which === "app" ? " | Where-Object { $_.CommandLine -notmatch '--type=' }" : "";
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='${name}'"${filter} | ForEach-Object { $_.ProcessId }`,
      ],
      { encoding: "utf8" },
    );
    return out.split(/\s+/).filter(Boolean).map(Number);
  }
  return execFileSync("ps", ["-axww", "-o", "pid=,args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) =>
      which === "app"
        ? line.includes(exe) &&
          !line.includes("--type=") &&
          !line.includes("zz-kill") &&
          !line.includes("doriface-host")
        : /doriface-host /.test(`${line} `) && / --exit-with-stdin| --listen /.test(line),
    )
    .map((line) => Number.parseInt(line.trim(), 10));
}
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** ms from `since` until none of `which` runs, or -1 after a minute. */
async function gone(which: readonly number[], since: number): Promise<number> {
  while (which.some(alive)) {
    if (Date.now() - since > 60_000) return -1;
    await sleep(10);
  }
  return Date.now() - since;
}
async function terminal(page: Page): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const button = (name: string) => page.getByRole("button", { name, includeHidden: true });
  const use = button("Use this computer");
  const fresh = button("New terminal").first();
  const lost = page.getByText(/Cannot reach your host/).first();
  await pane.or(use).or(fresh).or(lost).first().waitFor({ timeout: 90_000 });
  if (await use.isVisible()) {
    await use.click();
    await pane.or(fresh).first().waitFor({ timeout: 240_000 });
  }
  if (!(await pane.isVisible()) && (await lost.isVisible()))
    await pane.waitFor({ timeout: 60_000 }).catch(() => {
      throw new Error("Cannot reach your host");
    });
  if (!(await pane.isVisible())) await fresh.click({ timeout: 60_000 });
}
const KEEP = WIN ? " $keep = 42" : " keep=42";
const ask = (n: number): string => (WIN ? ` cls; echo "r${n}-$keep-$(40+2)"` : ` clear; echo "r${n}-$keep-$((40+2))"`);

let page = await openApp(exe);
await terminal(page);
await runCommand(page, PROMPT, `${KEEP}; echo set-$(${WIN ? "40+2" : "(40+2)"})`, "set-42");
say("first start", "terminal works", "hosts", pids("host").length);
await sleep(6_000);
const ROUNDS = Number(process.env["ROUNDS"] ?? "15");
let bad = 0;
for (let round = 1; round <= ROUNDS; round += 1) {
  const [app, host] = [pids("app"), pids("host")];
  if (app.length === 0) throw new Error("no app to end");
  const at = Date.now();
  for (const pid of app) process.kill(pid, "SIGKILL");
  const appGone = await gone(app, at);
  const hostGone = gone(host, at);
  const again = Date.now();
  try {
    page = await openApp(exe);
    await terminal(page);
    const shown = Date.now();
    await runCommand(page, PROMPT, ask(round), `r${round}-42-42`);
    say(
      `round ${round}`,
      "OK",
      "hosts before",
      host.length,
      "app gone ms",
      appGone,
      "host gone ms",
      await hostGone,
      "terminal on screen ms",
      shown - again,
      "answers ms",
      Date.now() - again,
      "same terminal",
    );
  } catch (error) {
    bad += 1;
    say(
      `round ${round}`,
      "FAIL",
      reason(error).slice(0, 200),
      "host gone ms",
      await hostGone,
      "hosts now",
      pids("host").length,
    );
    if (pids("app").length === 0) {
      page = await openApp(exe);
      await terminal(page).catch(() => undefined);
    }
  }
  await sleep(3_000);
}
say("RESULT", `${ROUNDS - bad} of ${ROUNDS}`, "hosts at the end", pids("host").length);
for (const pid of pids("app")) process.kill(pid);
process.exit(0);
