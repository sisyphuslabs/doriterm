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


const LOG = process.env["APPLOG"] ?? "app.log"; writeFileSync(LOG, ""); const delay = Number(process.env["KILL_DELAY"] ?? "0"); const lines = (): string => readFileSync(LOG, "utf8"); let page = await openApp(app.exe()); await page.evaluate(() => { const w = window as unknown as { __t: string[] }; w.__t = []; let last = -1; const look = (): void => { const n = document.querySelectorAll("[data-terminal]").length; if (n !== last) { last = n; w.__t.push(new Date().toISOString().slice(11, 23) + " terminals " + n); } }; look(); new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true }); });
const run = (what: string, exe: string, args: string[]): string => { let out = ""; try { out = execFileSync(exe, args, { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { const x = e as { stdout?: string; stderr?: string }; out = "FAILED " + String(e).split("\n")[0] + " | " + (x.stdout ?? "") + " | " + (x.stderr ?? ""); } const text = out.replace(/[A-Za-z0-9_+=-]{32,}/g, "<long>").replace(/\s+/g, " ").slice(0, 2600); say("B " + what + ": " + text); return out; };
const HC = (process.env["LOCALAPPDATA"] ?? "") + "\\Programs\\herdr-core\\herdr-core.exe";
async function whoEndedIt(): Promise<void> {
  say("B page: " + (await page.evaluate(() => (window as unknown as { __t: string[] }).__t.join(" ; "))) + " | HC_SESSION " + (process.env["HC_SESSION"] ?? "unset"));
  run("4 processes", "powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'dori|herdr|hc|powershell|pwsh|cmd|conhost|OpenConsole' } | ForEach-Object { '{0} parent {1} {2} {3} {4}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToString('HH:mm:ss.fff'), $_.Name, ($_.CommandLine -replace '--token \\S+','') }"]);
  run("1 status", HC, ["server", "status", "--json"]); const ls = run("2 ls --all", HC, ["ls", "--all", "--json"]);
  const ids = [...new Set([...ls.matchAll(/"(?:address|id|terminal)"\s*:\s*"([^"]+)"/g)].map((m) => m[1] ?? ""))].filter((x) => x !== "").slice(0, 6); for (const id of ids) { run("3 get " + id, HC, ["get", id, "--json"]); run("3 read " + id, HC, ["read", id]); }
  run("5 errors", "powershell.exe", ["-NoProfile", "-Command", "Get-WinEvent -FilterHashtable @{LogName='Application';Level=1,2;StartTime=(Get-Date).AddMinutes(-3)} -ErrorAction SilentlyContinue | ForEach-Object { $_.TimeCreated.ToString('HH:mm:ss') + ' ' + $_.ProviderName + ' ' + $_.Message }"]);
}
const t1 = Date.now(); try { await use(page); say("FIRST80 start 1 PASS " + (Date.now() - t1) + " ms"); await end(); process.exit(0); } catch (error) { await whoEndedIt(); await page.screenshot({ path: "shots/empty.png" }); await see(page, "start 1"); say("FIRST80 start 1 FAIL " + reason(error)); await end(); process.exit(1); }
