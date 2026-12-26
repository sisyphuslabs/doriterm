#!/usr/bin/env bun
/**
 * Connects an installed Doriterm to another computer, as a person with that computer's pairing link does, and runs a
 * command in a terminal there (#4744). .github/workflows/update-check.yml runs the released host on a Linux machine and
 * this on Windows:
 *
 *   bun scripts/update-check/remote.ts <installed app> <file with the pairing link>
 *
 * The answer names Linux, so a terminal of this computer cannot pass for the other one's.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { openApp, reason, runCommand, say } from "./terminal.ts";

const [exe, linkFile] = process.argv.slice(2);
if (exe === undefined || linkFile === undefined) throw new Error("usage: remote.ts <installed app> <link file>");
const link = readFileSync(linkFile, "utf8").trim();
if (!link.startsWith("doriface://pair#")) throw new Error(`${linkFile} holds no pairing link`);
mkdirSync("shots", { recursive: true });

const page = await openApp(exe, [link]);
try {
  await page.getByRole("button", { name: "They match" }).click({ timeout: 90_000 });
  await page.getByRole("link", { name: "Open terminals" }).click({ timeout: 90_000 });
  say("PAIRED with the other computer");
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const newTerminal = page.getByRole("button", { name: "New terminal" }).first();
  await pane.or(newTerminal).first().waitFor({ timeout: 90_000 });
  if (!(await pane.isVisible())) await newTerminal.click();
  await runCommand(page, /[$#]\s*$/, ' clear; echo "$(uname -s)-$((40+2))"', "Linux-42");
  say("REMOTE PASS: a command ran in the other computer's terminal");
} catch (error) {
  say(`REMOTE FAIL: ${reason(error)}`);
  say(`the app shows ${JSON.stringify((await page.locator("body").innerText()).slice(0, 1500))}`);
  process.exitCode = 1;
} finally {
  await page.screenshot({ path: "shots/remote.png" });
}
process.exit();
