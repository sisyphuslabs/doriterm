import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { PROMPT } from "../perf/app-session.ts";
import { installedApp } from "./installed-app.ts";
import { openApp, reason, runCommand, say } from "./terminal.ts";
const app0 = installedApp("nsis", process.argv[2] ?? "", []); const app = app0, SETUP = process.argv[3] ?? ""; mkdirSync("shots", { recursive: true });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const clean = (s: string): string => s.replace(/[A-Za-z0-9_+=-]{24,}/g, "<long>").replace(/\s+/g, " ");
const end = async (): Promise<void> => { for (const pid of app.mainPids()) process.kill(pid); for (let i = 0; i < 60 && app.mainPids().length > 0; i++) await sleep(500); };
const hosts = (): number => execFileSync("tasklist", ["/FI", "IMAGENAME eq doriface-host.exe"], { encoding: "utf8" }).split("doriface-host.exe").length - 1;
const saved = (page: Page): Promise<string> => page.evaluate(() => { const s = JSON.parse(localStorage.getItem("doriface.connection") ?? "{}"); return "mode " + s.mode + ", host " + (s.hostId ? "named" : "none"); });
const see = async (page: Page, what: string): Promise<void> => { say("SEE " + what + " | saved: " + (await saved(page).catch(() => "?")) + " | hosts running " + hosts() + " | " + clean(await page.locator("body").innerText().catch(() => "")).slice(0, 1500)); };
async function use(page: Page): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first(), button = page.getByRole("button", { name: "Use this computer", includeHidden: true }), more = page.getByRole("button", { name: "New terminal", includeHidden: true }).first();
  await pane.or(button).or(more).first().waitFor({ timeout: 60_000 });
  if (await button.isVisible()) { await button.click(); await pane.or(more).first().waitFor({ timeout: 200_000 }); }
  if (!(await pane.isVisible())) await more.click({ timeout: 60_000 });
  await runCommand(page, PROMPT, " cls; echo ok-$(40+2)", "ok-42");
}

let page = await openApp(app.exe()); await use(page); await sleep(15_000); await see(page, "start 1, joined");
await page.evaluate(() => { const KEY = "doriface.connection", put = Storage.prototype.setItem; Storage.prototype.setItem = function (k: string, v: string) { if (k !== KEY) put.call(this, k, v); }; localStorage.removeItem(KEY); }); await sleep(75_000); say("SETTING GONE, " + (await saved(page))); await end(); await sleep(4000);
if (SETUP !== "") { page = await openApp(app.exe()); await sleep(30_000); await see(page, "stuck in the released version"); say("STUCK BEFORE THE UPDATE " + (hosts() === 0)); await end(); await sleep(3000);
  execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Process -Wait -FilePath '" + SETUP + "' -ArgumentList '/S'"], { stdio: "inherit" }); await sleep(60_000); await end(); say("the cured version is installed over it"); await sleep(3000); }
let bad = 0; for (const n of [1, 2, 3]) { page = await openApp(app.exe()); try { await use(page); await sleep(8000); const now = await saved(page); const ok = hosts() > 0 && now.startsWith("mode loopback"); if (!ok) bad += 1; say("HEAL START " + n + " " + (ok ? "PASS" : "FAIL") + " by itself, " + now + ", hosts " + hosts()); } catch (error) { bad += 1; say("HEAL START " + n + " FAIL: " + reason(error)); await see(page, "heal start " + n); } await end(); await sleep(3000); }
say("RESULT heal " + (3 - bad) + " of 3"); process.exit(bad === 0 ? 0 : 1);