import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions, pressNewTab } from "./launch.ts";

interface Rig {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly url: string;
  readonly server: Server;
  readonly hc: ReturnType<typeof scratchHcSession>;
  readonly dir: string;
}
let rig: Rig | undefined;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "dd-open-entry-"));
  writeFileSync(join(dir, "clean-shell"), "#!/bin/sh\nexec /bin/bash --noprofile --norc -i\n", { mode: 0o755 });
  const server = createServer((_request, response) => response.end("<!doctype html><title>Linked page</title>"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/linked`;
  const hc = scratchHcSession();
  const env = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...hc.env,
      SHELL: "clean-shell",
      PATH: `${dir}:${process.env["PATH"] ?? ""}`,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
  // The system browser is the OS's: record what would reach it instead of opening one.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(globalThis, "__opened", opened);
    shell.openExternal = async (target: string) => void opened.push(target);
  });
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
  await pressNewTab(page, { timeout: 60_000 });
  // + > Terminal starts the terminal on the task after its menu closes, and the terminal then takes the focus (#3206).
  // The tests open + again at once: under load that late focus closed their menu before it drew (dev CI, open-entry:104),
  // so they start once the terminal has drawn its prompt and holds the keyboard.
  const terminal = page.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toContainText("$", { timeout: 60_000 });
  await expect(terminal.getByRole("textbox")).toBeFocused({ timeout: 30_000 });
  rig = { app, page, url, server, hc, dir };
});

test.afterAll(async () => {
  if (rig === undefined) return;
  try {
    await rig.app.close();
  } finally {
    rig.server.close();
    await rig.hc.dispose();
    rmSync(rig.dir, { recursive: true, force: true });
  }
});

const ready = (): Rig => {
  if (rig === undefined) throw new Error("the app did not launch");
  return rig;
};

/** The pages laid over the window by browser panes. */
const viewUrls = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(({ BrowserWindow, WebContentsView }) =>
    (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
      view instanceof WebContentsView ? [view.webContents.getURL()] : [],
    ),
  );

const systemOpened = (app: ElectronApplication): Promise<unknown> =>
  app.evaluate(() => Reflect.get(globalThis, "__opened"));

/** Prints the link in the focused terminal and clicks it with Ctrl (Cmd on a Mac), plus Shift when asked. */
async function clickLink(page: Page, url: string, shift = false): Promise<void> {
  const terminal = page.locator("[data-terminal]").last();
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`clear; echo 'see ${url} now'`);
  await page.keyboard.press("Enter");
  const row = terminal
    .locator(".term-row:not(.term-scrollback-row)")
    .filter({ hasText: /^see http/ })
    .last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 10.5 * cell, box.y + box.height / 2);
  if (shift) await page.keyboard.up("Shift");
  await page.keyboard.up(mod);
}

test("+ opens Terminal, File and Browser, in that order (#3201)", async () => {
  const { page } = ready();
  await page.getByRole("button", { name: "New tab" }).first().click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([/^Terminal/, "File", "Browser"]);
  await page.keyboard.press("Escape");
});

test("Browser opens a pane with no address and the keyboard in its address field; Enter loads what was typed (#3201)", async () => {
  const { app, page, url } = ready();
  await page.getByRole("button", { name: "New tab" }).first().click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Browser" }).click();
  const pane = page.locator('[data-slot="browser"]');
  const address = pane.getByRole("textbox", { name: "Address" });
  await expect(address).toBeFocused({ timeout: 15_000 });
  await expect(address).toHaveValue("");
  expect(await viewUrls(app)).toEqual([]);
  await page.keyboard.type(url);
  await page.keyboard.press("Enter");
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
  await pane.getByRole("button", { name: "Close browser" }).click();
  await expect.poll(() => viewUrls(app)).toEqual([]);
});

test("the palette's Open browser does the same as the menu's Browser (#3201)", async () => {
  const { page } = ready();
  await page.getByRole("button", { name: "Command palette" }).first().click();
  await page.getByRole("combobox", { name: "Command" }).fill("Open browser");
  await page.getByRole("option", { name: /^Open browser/ }).click();
  const pane = page.locator('[data-slot="browser"]');
  await expect(pane.getByRole("textbox", { name: "Address" })).toBeFocused({ timeout: 15_000 });
  await pane.getByRole("button", { name: "Close browser" }).click();
  await expect(pane).toHaveCount(0);
});

test("a web link opens in a browser pane by default; with Shift it goes to the system browser (#3201)", async () => {
  const { app, page, url } = ready();
  await clickLink(page, url);
  await expect(page.locator('[data-slot="browser"]')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
  expect(await systemOpened(app)).toEqual([]);

  await page.locator('[data-slot="browser"]').getByRole("button", { name: "Close browser" }).click();
  await expect.poll(() => viewUrls(app)).toEqual([]);
  await clickLink(page, url, true);
  await expect.poll(() => systemOpened(app)).toEqual([url]);
  await expect(page.locator('[data-slot="browser"]')).toHaveCount(0);
});

test("a stored System browser choice is kept: the link goes to the system browser, no pane (#3201)", async () => {
  const { app, page, url } = ready();
  await page.evaluate(() => localStorage.setItem("link-targets", JSON.stringify({ web: "open" })));
  await page.reload();
  await expect(page.locator("[data-terminal]").last()).toBeVisible({ timeout: 60_000 });
  await clickLink(page, url);
  await expect.poll(() => systemOpened(app)).toEqual([url, url]);
  await expect(page.locator('[data-slot="browser"]')).toHaveCount(0);
});
