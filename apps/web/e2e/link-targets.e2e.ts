import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { hostCore } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";
import { MACHINE_NAME } from "./machine.ts";
import { newOn, reconnect } from "./machine-switch.ts";
import { machineConnected } from "./sidebar-seed.ts";
import { PHONE } from "./phone-key-bar.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block" });

const URL_TEXT = "https://example.com/link-target";

/** Every href the page asked to open in a new tab; window.open is stubbed so a test never leaves the page. */
const opened = (page: Page): Promise<string[]> =>
  page.evaluate(() => (Reflect.get(window, "__opened") as string[] | undefined) ?? []);

async function linkPoint(terminal: Locator): Promise<{ x: number; y: number }> {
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
  return { x: box.x + 10.5 * cell, y: box.y + box.height / 2 };
}

async function clickLink(page: Page, terminal: Locator): Promise<void> {
  const at = await linkPoint(terminal);
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
}

/** Keeps what the page opens in a new tab in the page itself (`opened`), so a test never leaves it. */
const keepOpened = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, "__opened", { value: seen });
    window.open = (url?: string | URL) => {
      seen.push(String(url));
      return null;
    };
  });

/** A new terminal on the added machine that has printed a link to that machine's own port 5173. */
async function remoteLocalhostLink(page: Page): Promise<Locator> {
  reconnect();
  await machineConnected(MACHINE_NAME);
  await page.goto("/");
  await newOn(page).click({ force: true });
  const terminal = page.locator(`[data-terminal^="${MACHINE_NAME}/"]`).first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo 'see http://localhost:5173/ now'");
  await page.keyboard.press("Enter");
  await linkPoint(terminal);
  return terminal;
}

async function chooseWebTarget(page: Page, label: string): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Links");
  const segment = page.getByRole("group", { name: "Web links open in" }).getByRole("button", { name: label });
  await segment.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  await page.goto("/");
}

test("Settings, Links decides what Cmd/Ctrl+click on a web link does (#3091)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await keepOpened(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'see ${URL_TEXT} now'`);
  await page.keyboard.press("Enter");

  // The default keeps today's behaviour: the link opens at once.
  await clickLink(page, terminal);
  await expect.poll(() => opened(page)).toEqual([URL_TEXT]);

  await chooseWebTarget(page, "Ask");
  const asked = page.locator("[data-terminal]").last();
  await clickLink(page, asked);
  const menu = page.getByRole("menu", { name: "Link" });
  await expect(menu).toContainText(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await page.keyboard.press("Escape");

  await chooseWebTarget(page, "Copy link");
  await clickLink(page, page.locator("[data-terminal]").last());
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await expect(menu).toHaveCount(0);
});

for (const { whose, own } of [
  { whose: "this computer", own: true },
  { whose: "another computer", own: false },
])
  test(`in the desktop app, a localhost link of a connected host on ${whose} ${own ? "opens its page" : "names that host"}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const core = Promise.withResolvers<string>();
    await page.exposeFunction("thisComputer", () => (own ? core.promise : "another-core"));
    await page.addInitScript(() => {
      const made: string[] = [];
      Object.defineProperty(window, "__made", { value: made });
      Reflect.set(window, "doriface", {
        loopbackSupport: async () => ({ core: await Reflect.get(window, "thisComputer")(), net: false }),
        forwardLoopback: async () => ({ refused: "unknown method" }),
        browser: {
          show: async (_id: string, url: string) => void made.push(url),
          hide: async () => undefined,
          close: async () => undefined,
          command: async () => undefined,
          onState: () => () => undefined,
        },
      });
    });
    await page.goto("/");
    const { id, name } = hostCore();
    core.resolve(id);
    const terminal = await openNewTerminal(page);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("echo 'see http://localhost:5173/ now'");
    await page.keyboard.press("Enter");
    await clickLink(page, terminal);
    const pane = page.locator('[data-slot="browser"]');
    const made = (): Promise<string[]> => page.evaluate(() => Reflect.get(window, "__made"));
    if (own) {
      await expect.poll(made).toEqual(["http://localhost:5173/"]);
      await expect(pane.getByText(/^via /)).toHaveCount(0);
      return;
    }
    await expect(pane.getByRole("heading", { name: `localhost:5173 on ${name}` })).toBeVisible();
    await expect(pane.getByText(`via ${name}`)).toBeVisible();
    expect(await made()).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("other-host.png") });
  });

test("a localhost link of another machine names that machine, and opens here when asked to", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await keepOpened(page);
  const terminal = await remoteLocalhostLink(page);
  await clickLink(page, terminal);
  const menu = page.getByRole("menu", { name: "Link" });
  await expect(menu).toContainText(`localhost:5173 is on ${MACHINE_NAME}`);
  expect(await opened(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("asks.png") });
  await menu.getByRole("menuitem", { name: "Open on this device anyway" }).click();
  await expect.poll(() => opened(page)).toEqual(["http://localhost:5173/"]);
  // It asks each time.
  await clickLink(page, terminal);
  await expect(menu).toContainText(`localhost:5173 is on ${MACHINE_NAME}`);
});

test("this computer's own localhost link opens at once", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await keepOpened(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo 'see http://localhost:5173/ now'");
  await page.keyboard.press("Enter");
  await clickLink(page, terminal);
  await expect.poll(() => opened(page)).toEqual(["http://localhost:5173/"]);
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("the menu of another machine's localhost link names the machine and leaves the key bar free", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await keepOpened(page);
    await remoteLocalhostLink(page);
    await page.setViewportSize(PHONE.viewport);
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Spaces" }).tap();
    const main = page.getByRole("main");
    await main
      .getByRole("button", { name: /^web\b/ })
      .first()
      .tap();
    await main
      .getByRole("region", { name: "Tabs" })
      .getByRole("button", { name: /1 pane$/ })
      .tap();
    const terminal = page.locator(`[data-terminal^="${MACHINE_NAME}/"]`).first();
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("clear; seq 60; echo 'see http://localhost:5173/ now'; seq 3");
    await page.keyboard.press("Enter");
    await expect(terminal.locator(".term-row", { hasText: /^3\s*$/ }).last()).toBeVisible({ timeout: 15_000 });
    // A few rows above the key bar the menu has room below the link only over the keys, so it opens above it.
    const at = await linkPoint(terminal);
    await page.touchscreen.tap(at.x, at.y);
    const menu = page.getByRole("menu", { name: "Link" });
    await expect(menu).toContainText(`localhost:5173 is on ${MACHINE_NAME}`);
    await expect(menu.getByRole("menuitem", { name: "Open on this device anyway" })).toBeVisible();
    await atRest(page);
    await page.screenshot({ path: test.info().outputPath("asks-phone.png") });
    const [box, keys] = [
      await menu.boundingBox(),
      await page.getByRole("toolbar", { name: "Terminal keys" }).boundingBox(),
    ];
    if (box === null || keys === null) throw new Error("the menu or the key bar is not drawn");
    expect(box.y + box.height).toBeLessThanOrEqual(keys.y);
    await menu.getByRole("menuitem", { name: "Open on this device anyway" }).tap();
    await expect.poll(() => opened(page)).toEqual(["http://localhost:5173/"]);
  });
});
