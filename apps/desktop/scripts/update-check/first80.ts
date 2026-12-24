import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PROMPT } from "../perf/app-session.ts";
import { installedApp } from "./installed-app.ts";
import { openApp, reason, runCommand, say } from "./terminal.ts";
const app0 = installedApp("nsis", process.argv[2] ?? "", []); const app = app0; mkdirSync("shots", { recursive: true });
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


const LOG = process.env["APPLOG"] ?? "app.log"; writeFileSync(LOG, ""); const delay = Number(process.env["KILL_DELAY"] ?? "0"); const lines = (): string => readFileSync(LOG, "utf8"); let page = await openApp(app.exe()); let one = "PASS";
try { await use(page); } catch (error) { one = "FAIL " + reason(error); await see(page, "start 1"); say("START 1 host up " + /listening on ws/.test(lines()) + ", relay " + /relay: connected/.test(lines()) + ", mesh offer or join " + /mesh offer|mesh join/.test(lines())); }
const t0 = Date.now(); while (one === "PASS" && Date.now() - t0 < 60_000 && !/mesh: admitted/.test(lines())) await sleep(20); const joined = /mesh: admitted/.test(lines()); if (joined) await sleep(delay); const was = await saved(page).catch(() => "?"); for (const pid of app.mainPids()) process.kill(pid); for (let i = 0; i < 60 && app.mainPids().length > 0; i++) await sleep(250); await sleep(1500);
let later = ""; for (const n of [2, 3]) { page = await openApp(app.exe()); try { await use(page); later += " start " + n + " PASS"; } catch (error) { later += " start " + n + " FAIL " + reason(error); await see(page, "start " + n); } await end(); await sleep(1500); }
say("FIRST80 start 1 " + one + " | joined " + joined + ", killed +" + delay + " ms, page said " + was + " |" + later); process.exit(one === "PASS" && !later.includes("FAIL") && joined ? 0 : 1);