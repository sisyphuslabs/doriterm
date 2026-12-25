#!/usr/bin/env bun
/**
 * "Connect an MCP client" in the packed app, step by step, on the files of a build: walk-mcp.ts <v0.1.154> <the build>. The
 * release before is installed first, as a person who updates has it, and a browser is paired with it. The second computer is
 * a second state folder.
 */
import { chromium, type Locator, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { defaultStateDir } from "@doriface/host/state-dir";
import { WINDOWS } from "../perf/app-session.ts";
import { runCommand } from "./terminal.ts";
import {
  browserPage,
  clean,
  core,
  failed,
  hide,
  hosts,
  install,
  keepHost,
  openApp,
  type OpenApp,
  passed,
  run,
  secondComputer,
  shoot,
  sleep,
  start,
  step,
  summary,
  tell,
  within,
} from "./walk-kit.ts";

const [before, build] = process.argv.slice(2);
if (before === undefined || build === undefined) throw new Error("two versions");
const second = secondComputer();
/** The second computer's name, with capitals, as most computers have it. */
const ASSISTANT = process.env["ASSISTANT_NAME"] ?? "Minas-MacBook-Pro.local";
const SHELL = /[>$%#]\s*$/;
const answers = (word: string): readonly [string, string] => [
  WINDOWS ? ` cls; echo ${word}-$(40+2)` : ` clear; echo ${word}-$((40+2))`,
  `${word}-42`,
];

/** Opens this computer's terminal from whatever the app or the browser shows, and runs a command in it. */
async function terminal(page: Page, word: string): Promise<void> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const button = (name: string): Locator => page.getByRole("button", { name, includeHidden: true });
  const [use, fresh] = [button("Use this computer"), button("New terminal").first()];
  const refused = page.locator("[data-hc-install-error], [data-host-start-code]").first();
  await pane.or(use).or(fresh).first().waitFor({ timeout: 90_000 });
  if (await use.isVisible()) {
    await use.click();
    await pane.or(fresh).or(refused).first().waitFor({ timeout: 240_000 });
    if (await refused.isVisible()) throw new Error(`no terminal: ${await page.getByRole("alert").first().innerText()}`);
  }
  if (!(await pane.isVisible())) await fresh.click({ timeout: 60_000 });
  await runCommand(page, SHELL, ...answers(word));
}
/** Settings > This device, where MCP is. */
async function mcpSettings(page: Page): Promise<void> {
  await page.goto(new URL("/settings", page.url()).href);
  await page
    .getByRole("navigation", { name: "Settings", exact: true })
    .getByRole("button", { name: "This device", exact: true })
    .or(page.locator("[data-settings-list]").getByRole("button", { name: "This device", exact: true }))
    .filter({ visible: true })
    .click();
}
const plain = (text: string): string => text.replaceAll(/\W/g, "");
const mcpSwitch = (page: Page): Locator => page.getByRole("switch", { name: "MCP clients on this computer" });
const invite = (page: Page): Locator => page.getByRole("dialog", { name: "Connect an MCP client" });
const block = (dialog: Locator, label: string): Promise<string> =>
  dialog.locator(`div:has(> button[aria-label="${label}"]) > pre`).innerText();

const old = install(before);
tell(`installed: ${run(old.host, ["--version"]).text}`);
const oldHost = keepHost(old);
const chrome = await chromium.launch(
  process.env["CHROME"] ? { executablePath: process.env["CHROME"] } : { channel: "chrome" },
);
let web: Page | undefined;
await step("0", "a browser paired with v0.1.154 opens its terminals", [], async () => {
  const app = await openApp(old);
  try {
    await terminal(app.page, "old");
    const printed = run(oldHost, ["pair", "--web-origin", "https://app.doriterm.com", "--no-qr", "--wait-host", "60"]);
    const link = printed.text.split("\n").find((line) => line.includes("#h="));
    hide(
      link?.trim() ?? "",
      ...Array.from(printed.text.matchAll(/^(?:code|fingerprint|host) +(\S.*?)(?:  |$)/gm), (found) => found[1] ?? ""),
    );
    if (link === undefined) throw new Error(`no link (exit ${printed.code}): ${printed.text}`);
    web = await browserPage(chrome, link.trim());
    await web.getByRole("button", { name: "They match" }).click({ timeout: 90_000 });
    await web.getByRole("link", { name: "Open terminals" }).click({ timeout: 90_000 });
    await terminal(web, "before");
    return { seen: "a command ran in the browser's terminal", wrong: [] };
  } catch (error) {
    await shoot(app.page, "step-0-app");
    if (web !== undefined) await shoot(web, "step-0-browser");
    throw error;
  } finally {
    await app.quit();
  }
});

const now = install(build);
const installedNow = run(now.host, ["--version"]).text.trim();
tell(`installed: ${installedNow}`);
const expected = process.env["EXPECTED_VERSION"] ?? "";
if (expected !== "" && installedNow !== `doriface-host ${expected}`)
  throw new Error(`not ${expected}: ${installedNow}`);
const withHost = {
  PATH: `${dirname(now.host)}${delimiter}${process.env["PATH"] ?? ""}`,
  DORIFACE_HOST_STATE_DIR: second,
};
/** A command as the person at the second computer pastes it into a terminal. */
const paste = (command: string) =>
  WINDOWS
    ? start("powershell.exe", ["-NoProfile", "-Command", `${command}; exit $LASTEXITCODE`], withHost, false)
    : start("/bin/bash", ["-c", command], withHost, false);

const app = await openApp(now);
let command = "";
let hostId = "";
let opened = 0;
/** Presses the button and takes the command the dialog shows. */
async function invitation(): Promise<string> {
  await app.page.getByRole("button", { name: "Connect an MCP client" }).click({ timeout: 30_000 });
  const dialog = invite(app.page);
  await dialog.locator("[data-pair-code]").waitFor({ timeout: 30_000 });
  opened = Date.now();
  hide((await dialog.locator("[data-pair-code]").innerText()).trim());
  command = (await block(dialog, "Copy: Pairing command")).trim();
  const link = /'([^']+)'/.exec(command)?.[1] ?? "";
  hide(link, ...link.split(/[#&=]/));
  hostId = /connect --mcp (\S+)$/.exec((await block(dialog, "Copy: Claude Code config")).trim())?.[1] ?? "";
  hide(hostId);
  return command.replace(link, "<link>");
}
/** Whether the host's own offer is still the one in `command`: another one would make its link a wrong key. */
function offerNow(): string {
  const file = join(defaultStateDir(), "pairing.json");
  if (!existsSync(file)) return "the host holds no offer";
  const held = String(Reflect.get(Object(JSON.parse(readFileSync(file, "utf8"))), "linkSecret"));
  return command.includes(held) ? "the host holds this very offer" : "the host holds ANOTHER offer";
}
await step("1", "Connect an MCP client shows the command", [], async () => {
  await terminal(app.page, "new");
  await mcpSettings(app.page);
  await mcpSwitch(app.page).waitFor({ timeout: 30_000 });
  if (!(await app.page.getByRole("button", { name: "Connect an MCP client" }).isVisible()))
    await mcpSwitch(app.page).click();
  const words = await invitation();
  const says = (await invite(app.page).innerText()).split("OmO")[0]?.replaceAll(/\s+/g, " ").trim() ?? "";
  await shoot(app.page, "step-1");
  return {
    seen: `the command reads: ${words} | the dialog says: ${says}`,
    wrong: [
      !says.includes(process.env["SENTENCE"] ?? "") && "the dialog does not say the expected sentence",
      !/^doriface-host connect --mcp 'doriface:\/\/pair#[^'\s]+'$/.test(command) && "not the command",
      hostId === "" && "the config names no host",
    ],
  };
});

/** Runs the command on the second computer and approves it, as its owner does. */
async function pairSecond(shot: string) {
  const named =
    hostname() === ASSISTANT ? "the computer's own name" : `given by --name, this computer is called ${hostname()}`;
  if (hostname() !== ASSISTANT) command += ` --name '${ASSISTANT}'`;
  const [offer, running] = [offerNow(), hosts()];
  tell(`before the command: ${running}; ${offer}`);
  const pairing = paste(command);
  const started = Date.now();
  const gone = (): boolean => pairing.child.exitCode !== null;
  await within(60_000, () => /Compare this code there: \S/.test(pairing.err()) || gone());
  const there = /Compare this code there: (.+)/.exec(pairing.err())?.[1]?.trim() ?? "";
  if (there === "") {
    const facts = `the command ended after ${Date.now() - started} ms, ${started - opened} ms after the link was shown`;
    const dialog = (await invite(app.page).innerText()).includes("waiting for your approval")
      ? "waits"
      : "does not wait";
    throw new Error(
      `no code: ${pairing.err()} | ${facts} | before: ${offer}, after: ${offerNow()} | before: ${running}; now: ${hosts()} | the dialog ${dialog} | the host said: ${app.hostSaid()}`,
    );
  }
  hide(there);
  const waits = await invite(app.page)
    .getByText("waiting for your approval")
    .waitFor({ timeout: 20_000 })
    .then(
      () => true,
      () => false,
    );
  await shoot(app.page, `${shot}-waiting`);
  await app.page.goto(new URL("/", app.page.url()).href);
  const card = app.page.locator("[data-join-request]");
  await card.waitFor({ timeout: 60_000 });
  const here = (await card.getByLabel("Join code").innerText()).trim();
  hide(here);
  const says = (await card.innerText()).replace(here, "<code>");
  await shoot(app.page, `${shot}-question`);
  await card.getByRole("button", { name: "Approve" }).click();
  const code = await pairing.ended(60_000);
  return {
    seen: `the dialog ${waits ? "says it waits" : "did not say it waits"} | the question: ${says} | the command ended with ${code} | ${named}`,
    wrong: [
      !says.includes(ASSISTANT) && "the question does not name the computer",
      !waits && "the dialog did not hear of it",
      (here === "" || plain(here) !== plain(there)) && "the codes differ",
      code !== 0 && `not 0: ${pairing.err()}`,
    ],
  };
}
await step("2", "run on the second computer, the same code, approved, exit 0", ["1"], () => pairSecond("step-2"));
// What a person does after a refusal. The first one stays a failure; the steps after it are walked all the same.
for (const attempt of ["2b", "2c", "2d"]) {
  if (!passed("1") || ["2", "2b", "2c"].some(passed)) break;
  // oxlint-disable-next-line no-await-in-loop -- one invite after the other
  await step(attempt, "the same with a new invite", ["1"], async () => {
    await invite(app.page).getByRole("button", { name: "Close" }).last().click();
    await invitation();
    return pairSecond(`step-${attempt}`);
  });
}
const PAIRED = "2|2b|2c|2d";

await step("3", "devices list names it with mcp:read", [PAIRED], async () => {
  const { code, text } = run(now.host, ["devices", "list"]);
  const lines = text.trim().split("\n");
  for (const line of lines) hide(line.split("  ")[0] ?? "");
  const mine = lines.filter((line) => /\bmcp:/.test(line));
  return {
    seen: `${lines.length} devices: ${lines.map((line) => line.split("  ").slice(2).join("  ")).join(" | ")}`,
    wrong: [
      code !== 0 && `exit ${code}`,
      (mine.length !== 1 || !/  mcp:read  /.test(mine[0] ?? "")) && "not mcp:read alone",
      !(mine[0] ?? "").includes(ASSISTANT) && "not under its name",
    ],
  };
});

interface Answer {
  readonly isError: boolean;
  readonly structuredContent: { readonly message?: string; readonly stdout?: string };
}
await step("4", "over MCP ls works, exec needs the act scope", [PAIRED], async () => {
  const session = start(now.host, ["connect", "--mcp", hostId], withHost, true);
  const call = async (id: number, args: readonly string[]): Promise<Answer> => {
    const version = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
    const params = { ["_meta"]: version, name: "doriterm", arguments: { args } };
    session.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`);
    let found: Answer | undefined;
    await within(40_000, () => {
      const line = session
        .out()
        .split("\n")
        .slice(0, -1)
        .map((each) => JSON.parse(each) as { readonly id?: number; readonly result?: Answer })
        .find((each) => each.id === id);
      return (found = line?.result) !== undefined;
    });
    if (found === undefined) throw new Error(`no answer to ${args.join(" ")}: ${session.err()}`);
    return found;
  };
  const listed = await call(1, ["ls"]);
  const terminals: unknown = Object(JSON.parse(listed.structuredContent.stdout ?? "{}")).terminals;
  const refused = await call(2, ["exec", "true"]);
  const message = refused.structuredContent.message ?? "";
  session.child.stdin?.end();
  const code = await session.ended(20_000);
  return {
    seen: `ls: ${Array.isArray(terminals) ? terminals.length : "no"} terminals | exec true: ${message} | the session ended with ${code}`,
    wrong: [
      (listed.isError || !Array.isArray(terminals) || terminals.length === 0) && "ls listed nothing",
      !refused.isError && "exec ran",
      !message.includes("needs the act scope") && "it does not name the scope",
      !message.includes("doriface-host pair --mcp act") && "it does not name the command",
    ],
  };
});

await step("5", "without --mcp the same key is refused", [PAIRED], async () => {
  const session = start(now.host, ["connect", hostId], withHost, true);
  session.child.stdin?.on("error", () => undefined);
  const code = await session.ended(40_000);
  if (code === undefined) session.child.kill();
  return {
    seen: `it ended with ${code}, ${session.out().length} bytes answered: ${session.err()}`,
    wrong: [
      (code === undefined || code === 0) && "it was not refused",
      session.out() !== "" && "the host answered",
      !/4401|does not know this machine|MCP only/.test(session.err()) && "another reason than the pairing",
    ],
  };
});

await step("6", "the browser paired before still opens its terminals", ["0"], async () => {
  if (web === undefined) throw new Error("no browser");
  await web.goto("https://app.doriterm.com/");
  await terminal(web, "after").finally(() => web === undefined || shoot(web, "step-6"));
  return { seen: "a command ran in the browser's terminal", wrong: [] };
});
for (const [number, name] of [
  ["8a", "Forty-Characters-Long-Computer-Name.home"],
  ["8b", "minas-laptop"],
] as const)
  // oxlint-disable-next-line no-await-in-loop -- one assistant after the other
  await step(number, `another assistant, on a computer called ${name}`, ["1"], async () => {
    await mcpSettings(app.page);
    await invitation();
    const env = { ...withHost, DORIFACE_HOST_STATE_DIR: secondComputer() };
    let sentence = "Approving lets this agent";
    const line = `${command} --name '${name}'`;
    const pairing = WINDOWS
      ? start("powershell.exe", ["-NoProfile", "-Command", `${line}; exit $LASTEXITCODE`], env, false)
      : start("/bin/bash", ["-c", line], env, false);
    await within(60_000, () => /Compare this code there: \S/.test(pairing.err()) || pairing.child.exitCode !== null);
    const there = /Compare this code there: (.+)/.exec(pairing.err())?.[1]?.trim() ?? "";
    hide(there);
    if (there === "") throw new Error(`no code: ${pairing.err()}`);
    await app.page.goto(new URL("/", app.page.url()).href);
    const card = app.page.locator("[data-join-request]");
    await card.waitFor({ timeout: 60_000 });
    const here = (await card.getByLabel("Join code").innerText()).trim();
    hide(here);
    const title = await card.getByRole("heading").innerText();
    if (number === "8b") {
      await app.page.goto(new URL("/settings#machines", app.page.url()).href);
      const row = app.page.locator('[data-mesh-group="pending"]');
      await row.getByText("Approving lets").waitFor({ timeout: 30_000 });
      sentence = await row.getByText("Approving lets").first().innerText();
      await app.page.goto(new URL("/", app.page.url()).href);
      await card.waitFor({ timeout: 30_000 });
    }
    await card.getByRole("button", { name: "Approve" }).click();
    const code = await pairing.ended(60_000);
    const listed =
      run(now.host, ["devices", "list"])
        .text.split("\n")
        .find((each) => each.endsWith(name)) ?? "";
    return {
      seen: `the question: ${title} | the row: ${sentence} | the command ended with ${code} | in the list: ${listed.split("  ").slice(2).join("  ")}`,
      wrong: [
        !sentence.startsWith("Approving lets this agent ") &&
          sentence !== "Approving lets this agent" &&
          "the row says it otherwise",
        sentence.includes(name) && "the name stands in what approving gives",
        !title.includes(name) && "the question does not name the computer",
        plain(here) !== plain(there) && "the codes differ",
        code !== 0 && `not 0: ${pairing.err()}`,
        !/  mcp:read  /.test(listed) && "not listed with mcp:read",
      ],
    };
  });
await app.quit();

/** Presses the button in the new app while a host of v0.1.154 runs, and reads what the app offers. */
async function askOldHost({ page }: OpenApp, shot: string) {
  await mcpSettings(page);
  await mcpSwitch(page).waitFor({ timeout: 60_000 });
  const connect = page.getByRole("button", { name: "Connect an MCP client" });
  const offered = await within(20_000, () => connect.isVisible());
  if (offered) await connect.click();
  else if (await mcpSwitch(page).isEnabled()) await mcpSwitch(page).click();
  if (!offered && (await within(10_000, () => connect.isVisible()))) await connect.click();
  const place = (await invite(page).isVisible()) ? invite(page) : page.locator("main").last();
  const told = await within(30_000, async () => /too old|already runn/i.test(await place.innerText()));
  const says = await place.innerText();
  await shoot(page, shot, place);
  const shows = (await page.locator("[data-pair-code]").count()) > 0 || /doriface-host connect --mcp/.test(says);
  return {
    seen: clean(says).slice(0, 700),
    wrong: [
      shows && "the app shows an invite",
      !told && "no word about the old host",
      // Windows: the app cannot ask a host that runs by itself, and says to quit it instead, which is right as well.
      !/update and restart it|update the host/i.test(says) &&
        !(WINDOWS && /Another Doriterm host is already running on this computer\.\s+Quit it/.test(says)) &&
        "it does not say to update the host",
    ],
  };
}
await step("7a", "with the host of v0.1.154 started by the new app: no invite, a notice to update", [], async () => {
  const again = await openApp(now, { DORIFACE_HOST_BIN: oldHost });
  return askOldHost(again, "step-7a").finally(() => again.quit());
});
await step("7b", "with the host of v0.1.154 already running by itself: no invite, a notice to update", [], async () => {
  const service = start(oldHost, ["--listen", "127.0.0.1:0", "--hc", core()], {}, false);
  try {
    if (!(await within(30_000, () => service.err().includes("listening on")))) throw new Error(service.err());
    const again = await openApp(now);
    return await askOldHost(again, "step-7b").finally(() => again.quit());
  } finally {
    service.child.kill();
    await service.ended(10_000);
  }
});
await step("7c", "that host is quit, Retry: the new host runs and its invite pairs an assistant", [], async () => {
  const service = start(oldHost, ["--listen", "127.0.0.1:0", "--hc", core()], {}, false);
  let again: OpenApp | undefined;
  try {
    if (!(await within(30_000, () => service.err().includes("listening on")))) throw new Error(service.err());
    again = await openApp(now);
    const { page } = again;
    // The button stands in the workspace; Settings lies over it.
    await page.goto(new URL("/", page.url()).href);
    const retry = page.getByRole("button", { name: "Retry", exact: true }).first();
    const stopped = await retry.waitFor({ timeout: 30_000 }).then(
      () => true,
      () => false,
    );
    service.child.kill();
    await service.ended(10_000);
    await sleep(3_000);
    if (stopped) await retry.click();
    // Without that stop the app uses the old host through its own door, and starts a new one when it is opened again.
    else {
      await again.quit();
      again = await openApp(now);
    }
    const retried = again;
    await terminal(retried.page, "again");
    await mcpSettings(retried.page);
    const connect = retried.page.getByRole("button", { name: "Connect an MCP client" });
    await mcpSwitch(retried.page).waitFor({ timeout: 60_000 });
    if (!(await within(10_000, () => connect.isVisible()))) await mcpSwitch(retried.page).click();
    await connect.click({ timeout: 30_000 });
    const dialog = invite(retried.page);
    await dialog.locator("[data-pair-code]").waitFor({ timeout: 30_000 });
    hide((await dialog.locator("[data-pair-code]").innerText()).trim());
    const line = (await block(dialog, "Copy: Pairing command")).trim();
    const link = /'([^']+)'/.exec(line)?.[1] ?? "";
    hide(link, ...link.split(/[#&=]/));
    const pairing = paste(line);
    await within(60_000, () => /Compare this code there: \S/.test(pairing.err()) || pairing.child.exitCode !== null);
    const there = /Compare this code there: (.+)/.exec(pairing.err())?.[1]?.trim() ?? "";
    hide(there);
    if (there === "") throw new Error(`no code: ${pairing.err()}`);
    await retried.page.goto(new URL("/", retried.page.url()).href);
    const card = retried.page.locator("[data-join-request]");
    await card.waitFor({ timeout: 60_000 });
    const here = (await card.getByLabel("Join code").innerText()).trim();
    hide(here);
    await card.getByRole("button", { name: "Approve" }).click();
    const code = await pairing.ended(60_000);
    return {
      seen: `${stopped ? "the app had stopped at the old host, Retry pressed" : "NO Retry was shown; the app was opened again"} | a command ran in a terminal | the same code: ${plain(here) === plain(there)} | the command ended with ${code}`,
      wrong: [
        WINDOWS && !stopped && "Retry was not pressed",
        plain(here) !== plain(there) && "the codes differ",
        code !== 0 && `not 0: ${pairing.err()}`,
      ],
    };
  } catch (error) {
    if (again !== undefined) await shoot(again.page, "step-7c");
    throw error;
  } finally {
    service.child.kill();
    await again?.quit().catch(() => undefined);
  }
});
await chrome.close();
summary();
process.exit(failed() ? 1 : 0);
