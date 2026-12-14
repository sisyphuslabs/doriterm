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
    shell.openExternal = async (target: string) => {
      opened.push(target);
      const next: PromiseWithResolvers<void> | undefined = Reflect.get(globalThis, "__nextOpen");
      next?.resolve();
    };
  });
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
  await pressNewTab(page, { timeout: 60_000 });
  await expect(page.locator('[data-focused="true"] [data-terminal]')).toContainText("$", { timeout: 60_000 });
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

const systemOpened = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => Reflect.get(globalThis, "__opened"));

async function systemOpenedAfter(app: ElectronApplication, click: () => Promise<void>): Promise<string[]> {
  // The main process can receive the open before Playwright returns from the click.
  await app.evaluate(() => {
    Reflect.set(globalThis, "__nextOpen", Promise.withResolvers<void>());
  });
  try {
    await click();
    return await app.evaluate(async () => {
      const next: PromiseWithResolvers<void> = Reflect.get(globalThis, "__nextOpen");
      const timer = setTimeout(
        () => next.reject(new Error("No shell.openExternal call within 30 s of the click")),
        30_000,
      );
      try {
        await next.promise;
        return Reflect.get(globalThis, "__opened");
      } finally {
        clearTimeout(timer);
      }
    });
  } finally {
    await app.evaluate(() => Reflect.deleteProperty(globalThis, "__nextOpen"));
  }
}

async function printLinks(page: Page, ...urls: string[]): Promise<void> {
  const terminal = page.locator("[data-terminal]").last();
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`printf 'see %s now\\n' ${urls.map((url) => `'${url}'`).join(" ")}`);
  await page.keyboard.press("Enter");
}

/** Clicks a printed link with Ctrl (Cmd on a Mac), plus Shift when asked. */
async function clickLink(page: Page, url: string, shift = false): Promise<void> {
  const terminal = page.locator("[data-terminal]").last();
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: `see ${url} now` });
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  await row.click({
    position: { x: 10.5 * cell, y: 1 },
    modifiers: shift ? ["ControlOrMeta", "Shift"] : ["ControlOrMeta"],
    timeout: 15_000,
  });
}

/** Closes the tab in view from its close button, as a browser pane alone in its tab closes. */
const closeShownTab = (page: Page) =>
  page
    .locator("[data-tab-id]", { has: page.getByRole("tab", { selected: true }) })
    .getByRole("button", { name: /^Close / })
    .click();

test("+ lists every kind of pane as peers: Terminal, File, Files, Diff, Browser, Devices, Sessions (#3201, #3330, #3394)", async () => {
  const { page } = ready();
  await page.getByRole("button", { name: "New tab" }).first().click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    /^Terminal/,
    "File",
    "Files",
    "Diff",
    /^Browser/,
    /^Devices/,
    /^Sessions/,
  ]);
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
  await closeShownTab(page);
  await expect.poll(() => viewUrls(app)).toEqual([]);
});

test("the palette's Open browser does the same as the menu's Browser (#3201)", async () => {
  const { page } = ready();
  await page.getByRole("button", { name: "Command palette" }).first().click();
  await page.getByRole("combobox", { name: "Command" }).fill("Open browser");
  await page.getByRole("option", { name: /^Open browser/ }).click();
  const pane = page.locator('[data-slot="browser"]');
  await expect(pane.getByRole("textbox", { name: "Address" })).toBeFocused({ timeout: 15_000 });
  await closeShownTab(page);
  await expect(pane).toHaveCount(0);
});

test("a web link opens in a browser pane by default; with Shift it goes to the system browser (#3201)", async () => {
  const { app, page, url } = ready();
  const tabs = await page.getByRole("tab").count();
  await printLinks(page, url);
  await clickLink(page, url);
  // Beside the terminal it was clicked in, as a file link opens: the same tab, split (#3330).
  const shown = page.locator('[role="tabpanel"]:not([hidden])');
  const pane = shown.locator('section[data-pane-kind="browser"]');
  await expect(pane).toBeVisible({ timeout: 15_000 });
  await expect(shown.locator("[data-terminal]")).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(tabs);
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
  expect(await systemOpened(app)).toEqual([]);

  await pane.getByRole("button", { name: "Close pane", exact: true }).click();
  await expect.poll(() => viewUrls(app)).toEqual([]);
  expect(await systemOpenedAfter(app, () => clickLink(page, url, true))).toEqual([url]);
  await expect(page.locator('[data-slot="browser"]')).toHaveCount(0);
});

test("a stored System browser choice is kept: the link goes to the system browser, no pane (#3201)", async () => {
  const { app, page, url } = ready();
  await page.evaluate(() => localStorage.setItem("link-targets", JSON.stringify({ web: "open" })));
  await page.reload();
  await expect(page.locator("[data-terminal]").last()).toBeVisible({ timeout: 60_000 });
  const stored = `${url}/stored`;
  await printLinks(page, stored);
  expect(await systemOpenedAfter(app, () => clickLink(page, stored))).toEqual([url, stored]);
  await expect(page.locator('[data-slot="browser"]')).toHaveCount(0);
});

test("Shift-click opens the requested row when the next row is another web link (#3734)", async () => {
  const { app, page, url } = ready();
  const requested = `${url}/first`;
  const next = `${url}/next`;
  const before = await systemOpened(app);
  await printLinks(page, requested, next);
  await expect(page.locator(".term-row").filter({ hasText: `see ${next} now` })).toBeVisible();
  expect(await systemOpenedAfter(app, () => clickLink(page, requested, true))).toEqual([...before, requested]);
});
