import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";
import { readSavedEnv } from "./saved-env.ts";

// A kept terminal's program is lost and another one starts during a break that is over within 10 s: what was typed for
// the old one does not run in the new one, and the person is told (#5183).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

let host: FakeRelayHost | undefined;
let folder = "";
let wire: RelayLine;
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "lost-"));
  host = await startFakeRelayHost({ terminal: true });
  wire = relayLine();
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
  rmSync(folder, { recursive: true });
});

async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

for (const [when, begin, says] of [
  [
    "typed once the page knew of the break",
    async (page: Page, command: string) => {
      wire.close();
      await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeVisible({ timeout: 20_000 });
      await run(page, command);
    },
    // Or in doubt, when the line before it had no answer yet as the connection went.
    /Not sent: your last typing \(the program restarted\)|Typed input may not have arrived/,
  ],
  [
    "typed into a line that had just gone silent",
    async (page: Page, command: string) => {
      wire.silence();
      await run(page, command);
    },
    /Typed input may not have arrived/,
  ],
] as const)
  test(`a command for a program that was lost and restarted during a short break is told: ${when}`, async ({
    page,
  }) => {
    if (host === undefined) throw new Error("no host");
    await host.route(page, wire.observer);
    await page.goto(await host.pairingLink());
    await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
    await page
      .getByRole("link", { name: "Open terminals" })
      .or(page.getByRole("button", { name: "Open terminals" }))
      .click({ timeout: 30_000 });
    const terminal = page.locator("[data-terminal]").first();
    await expect(terminal).toContainText("$", { timeout: 30_000 });
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    await terminal.getByRole("textbox").focus();
    // The test's own hc asks this terminal's core, by the shell's environment.
    const saved = join(folder, "env");
    await run(page, `env > ${saved}.part; mv ${saved}.part ${saved}`);
    await expect.poll(() => existsSync(saved)).toBe(true);
    const env = Object.fromEntries(
      readFileSync(saved, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("HC_"))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    const { hc } = readSavedEnv(E2E_HOST_ENV);
    const ask = (...args: string[]): string =>
      execFileSync(hc, args, { env: { ...process.env, ...env }, encoding: "utf8" });
    const pid = (): number | null => (JSON.parse(ask("get", address, "--json")) as { pid?: number | null }).pid ?? null;
    ask("keep", address);
    const old = pid();
    if (old === null) throw new Error(`${address} has no program`);
    await run(page, "echo ready-$((40+2))");
    await expect(terminal).toContainText("ready-42");

    const mark = join(folder, "mark");
    await begin(page, `echo old > ${mark}`);
    process.kill(old, "SIGKILL");
    await expect.poll(() => pid() ?? old, { timeout: 20_000 }).not.toBe(old);
    wire.back();

    const notice = page.locator("[data-held-input]");
    await expect(notice).toContainText(says, { timeout: 30_000 });
    await notice.getByRole("button", { name: "Type on", exact: true }).click();
    await page.locator("[data-terminal]").first().getByRole("textbox").focus();
    await run(page, "echo after-$((40+2))");
    await expect(page.locator("[data-terminal]").first()).toContainText("after-42", { timeout: 15_000 });
    expect(existsSync(mark), "it did not run in the new shell").toBe(false);
  });
