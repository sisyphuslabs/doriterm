// Typing and IME latency in the desktop app (#3545, budgets B2-B4): the web harness's scenarios (apps/web/perf/typing.ts)
// against one Electron window on a scratch hc session. B3 over the relay stays with the web harness and the relay job.
import {
  _electron as electron,
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cdpOf, measure } from "../../web/perf/measure.ts";
import { addProbe } from "../../web/perf/probe.ts";
import { holdKey, LATIN, pasteBlock, preeditLatencies, typeHangul, typeKeys } from "../../web/perf/typing.ts";
import { atRest } from "../e2e/at-rest.ts";
import { scratchHcSession } from "../e2e/hc-session.ts";
import { launchOptions, pressNewTab } from "../e2e/launch.ts";

let app: ElectronApplication | undefined;
let page: Page | undefined;
let cleanup: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  const hc = scratchHcSession();
  const profile = mkdtempSync(join(tmpdir(), "dp-profile-"));
  const shellHome = mkdtempSync(join(tmpdir(), "dp-shell-"));
  // A plain sh, as the web harness types into: no readline, so no bracketed paste, and a multi-line paste asks first.
  writeFileSync(join(shellHome, "clean-shell"), "#!/bin/sh\nexec /bin/sh -i\n", { mode: 0o755 });
  const env = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...hc.env,
      SHELL: "clean-shell",
      PATH: `${shellHome}:${process.env["PATH"] ?? ""}`,
      HOME: shellHome,
      PS1: "$ ",
      ENV: "",
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const options = await launchOptions([`--user-data-dir=${profile}`], { env });
  // A checkout launch loads hide-windows.cjs, which keeps every window hidden; Chromium throttles a hidden window's
  // frames to about one a second, so every key would measure that. Under xvfb the window can be shown.
  const hook = options.args.indexOf("-r");
  const args = hook === -1 ? options.args : options.args.filter((_, index) => index !== hook && index !== hook + 1);
  app = await electron.launch({ ...options, args });
  cleanup = async () => {
    await hc.dispose();
    rmSync(profile, { recursive: true, force: true });
    rmSync(shellHome, { recursive: true, force: true });
  };
  page = await app.firstWindow();
  // The window has loaded before the spec holds it: the probe goes in as an init script and the page loads once more.
  await addProbe(page);
  await page.reload();
  await page.getByRole("button", { name: "Use this computer" }).click();
});

test.afterAll(async () => {
  try {
    await app?.close();
  } finally {
    await cleanup?.();
  }
});

/** A fresh terminal tab, focused, at its prompt. */
async function openTerminal(): Promise<{ readonly page: Page; readonly terminal: Locator }> {
  if (page === undefined) throw new Error("the app did not launch");
  await pressNewTab(page, { timeout: 30_000 });
  const terminal = page.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await atRest(page);
  return { page, terminal };
}

test("type-latin", async () => {
  const { page: window, terminal } = await openTerminal();
  await measure(window, "type-latin", () => typeKeys(window, terminal, LATIN));
});

test("type-hangul", async () => {
  const { page: window, terminal } = await openTerminal();
  await measure(window, "type-hangul", async () => typeHangul(window, terminal, await cdpOf(window)));
});

test("ime-preedit", async () => {
  const { page: window, terminal } = await openTerminal();
  const cdp = await cdpOf(window);
  if (cdp === null) throw new Error("no CDP session in the Electron window");
  await measure(window, "ime-preedit", () => preeditLatencies(terminal, cdp));
});

test("paste-10k", async () => {
  const { page: window, terminal } = await openTerminal();
  await measure(window, "paste-10k", async () => {
    const pasted = await pasteBlock(window, terminal);
    await atRest(window);
    return pasted;
  });
});

test("key-repeat", async () => {
  const { page: window, terminal } = await openTerminal();
  await measure(window, "key-repeat", () => holdKey(window, terminal, "x"));
});
