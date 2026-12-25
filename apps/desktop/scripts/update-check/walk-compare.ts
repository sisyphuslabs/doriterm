#!/usr/bin/env bun
/**
 * The same pairing in both versions, three times each and in turn: walk-compare.ts <v0.1.154> <the build>. Each version has
 * a host of its own (state folder and profile), so neither can disturb the other. Every try takes a new invite and a new
 * second computer.
 */
import type { Locator, Page } from "@playwright/test";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { WINDOWS } from "../perf/app-session.ts";
import {
  failed,
  hide,
  hosts,
  install,
  openApp,
  secondComputer,
  start,
  step,
  summary,
  tell,
  within,
} from "./walk-kit.ts";

const [before, build] = process.argv.slice(2);
const scratch = process.env["RUNNER_TEMP"] ?? "";
if (before === undefined || build === undefined || scratch === "") throw new Error("two versions and RUNNER_TEMP");

async function ready(page: Page): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const button = (name: string): Locator => page.getByRole("button", { name, includeHidden: true });
  const use = button("Use this computer");
  await pane.or(use).or(button("New terminal").first()).first().waitFor({ timeout: 90_000 });
  if (await use.isVisible()) await use.click();
  await pane.or(button("New terminal").first()).first().waitFor({ timeout: 240_000 });
}
async function invitation(page: Page): Promise<string> {
  await page.goto(new URL("/settings", page.url()).href);
  await page
    .getByRole("navigation", { name: "Settings", exact: true })
    .getByRole("button", { name: "This device", exact: true })
    .or(page.locator("[data-settings-list]").getByRole("button", { name: "This device", exact: true }))
    .filter({ visible: true })
    .click();
  const connect = page.getByRole("button", { name: "Connect an MCP client" });
  const toggle = page.getByRole("switch", { name: "MCP clients on this computer" });
  await toggle.waitFor({ timeout: 30_000 });
  // The switch answers once the host has.
  await within(10_000, () => toggle.isEnabled());
  if (!(await toggle.isChecked())) await toggle.click();
  await connect.click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Connect an MCP client" });
  await dialog.locator("[data-pair-code]").waitFor({ timeout: 30_000 });
  hide((await dialog.locator("[data-pair-code]").innerText()).trim());
  const command = await dialog.locator('div:has(> button[aria-label="Copy: Pairing command"]) > pre').innerText();
  const link = /'([^']+)'/.exec(command)?.[1] ?? "";
  hide(link, ...link.split(/[#&=]/));
  return command.trim();
}
const versions = [
  ["v0.1.154", before],
  ["v0.1.155-rc.1", build],
] as const;
for (const turn of [1, 2, 3])
  for (const [name, from] of versions)
    // oxlint-disable-next-line no-await-in-loop -- one app after the other
    await step(`${name} try ${turn}`, "an assistant pairs with the app's own invite", [], async () => {
      const installed = install(from);
      const state = join(homedir(), `walk-state-${name}`);
      const app = await openApp(installed, { DORIFACE_HOST_STATE_DIR: state }, join(scratch, `profile-${name}`));
      try {
        await ready(app.page);
        const command = await invitation(app.page);
        const second = secondComputer();
        const env = {
          PATH: `${dirname(installed.host)}${delimiter}${process.env["PATH"] ?? ""}`,
          DORIFACE_HOST_STATE_DIR: second,
        };
        const running = hosts();
        const began = Date.now();
        const pairing = WINDOWS
          ? start("powershell.exe", ["-NoProfile", "-Command", `${command}; exit $LASTEXITCODE`], env, false)
          : start("/bin/bash", ["-c", command], env, false);
        const gone = (): boolean => pairing.child.exitCode !== null;
        await within(60_000, () => pairing.err().includes("Compare this code there: ") || gone());
        const ms = Date.now() - began;
        const code = /Compare this code there: (.+)/.exec(pairing.err())?.[1]?.trim();
        if (code === undefined)
          throw new Error(`refused after ${ms} ms: ${pairing.err()} | ${running} | the host said: ${app.hostSaid()}`);
        hide(code);
        await app.page.goto(new URL("/", app.page.url()).href);
        const card = app.page.locator("[data-join-request]");
        await card.waitFor({ timeout: 60_000 });
        await card.getByRole("button", { name: "Approve" }).click();
        const ended = await pairing.ended(60_000);
        const wrong = [ended !== 0 && `not 0: ${pairing.err()} | the host said: ${app.hostSaid()}`];
        return { seen: `the code came after ${ms} ms, the command ended with ${ended} | ${running}`, wrong };
      } finally {
        await app.quit();
      }
    });
tell(hosts());
summary();
process.exit(failed() ? 1 : 0);
