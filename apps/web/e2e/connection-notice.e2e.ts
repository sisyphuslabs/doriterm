import { devices, type Locator, type Page } from "@playwright/test";
import { expect, openNewTerminal, pressNewTab, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];

/** What the screen says about the connection, wherever it says it. */
const notice = (page: Page, text: RegExp) => page.getByRole("status").filter({ hasText: text });
const OFFLINE = /Offline/;
const RECONNECTING = /Reconnecting/;
/** The one indicator past the delay: that it reconnects, or (on a phone) why the host cannot be reached yet. */
const INDICATOR = /Reconnecting|Can't connect/;
const ANY_NOTICE = /Offline|Reconnecting|Can't connect|may be missing/;
const onlineDot = (page: Page) => page.locator('[data-machine-dot="online"]');
/** reconnect-status.tsx LINK_NOTICE_TIMING: a lost link goes unsaid this long. */
const SAID_AFTER_MS = 10_000;

/** What the OS says about the network, as the page sees it; a link to 127.0.0.1 keeps its own state either way. */
const osOnline = (page: Page, online: boolean) =>
  page.evaluate((value) => {
    Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => value });
    dispatchEvent(new Event(value ? "online" : "offline"));
  }, online);

/**
 * Pairs the page with a host across the network over the relay (#462: the loopback link only ever reaches this
 * computer), and keeps those settings across loads: the fixture seeds loopback settings on every load.
 */
async function pairAcrossTheNetwork(page: Page, host: FakeRelayHost): Promise<void> {
  await host.route(page);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
  const paired = await page.evaluate(() => localStorage.getItem("doriface.connection"));
  if (paired === null) throw new Error("pairing saved no connection");
  await page.addInitScript((value) => localStorage.setItem("doriface.connection", value), paired);
}

async function echoes(page: Page, marker: string): Promise<void> {
  const terminal = page.locator("[data-terminal]").filter({ visible: true }).first();
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo ${marker}-$((2+3))`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(`${marker}-5`, { timeout: 20_000 });
}

/**
 * Call before the outage: records every connection notice the page shows from now on, however briefly, so a spec can
 * say none appeared. A MutationObserver sees each one as React puts it in, not only where a poll happens to look.
 */
async function recordNotices(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate((source) => {
    const pattern = new RegExp(source);
    const seen: string[] = [];
    const look = (): void => {
      for (const status of document.querySelectorAll('[role="status"]')) {
        const text = status.textContent ?? "";
        if (pattern.test(text) && !seen.includes(text)) seen.push(text);
      }
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
    Reflect.set(window, "__noticesSeen", seen);
  }, ANY_NOTICE.source);
  return () => page.evaluate(() => [...(Reflect.get(window, "__noticesSeen") as string[])]);
}

/** The one indicator: small, outside the terminal, with nothing in it to press. */
async function expectSmallAndOutside(indicator: Locator, terminal: Locator): Promise<void> {
  const box = await indicator.boundingBox();
  const area = await terminal.boundingBox();
  if (box === null || area === null) throw new Error("the indicator or the terminal is not laid out");
  expect(box.height).toBeLessThanOrEqual(28);
  const overlaps = box.y < area.y + area.height && box.y + box.height > area.y && box.x < area.x + area.width;
  expect(overlaps && box.x + box.width > area.x).toBe(false);
  await expect(indicator.getByRole("button", { name: /^(Try again|Retry|Reconnect|Settings)$/ })).toHaveCount(0);
}

for (const device of ["desktop", "phone"] as const) {
  test.describe(device, () => {
    if (device === "phone") test.use({ ...phone });

    async function openTerminal(page: Page): Promise<Locator> {
      await page.goto("/");
      if (device === "desktop") return openNewTerminal(page);
      await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
      await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
      const terminal = page.locator("[data-terminal]");
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      return terminal;
    }

    /**
     * The page keeps the screen, resumes by itself and reads back what it missed: a 3 s blip needs nothing from the
     * person and says nothing, anywhere, not even for a moment (#2033).
     */
    test("a 3 s blip shows no notice at all", async ({ page }) => {
      const socket = await routeHcSocket(page);
      await openTerminal(page);
      const seen = await recordNotices(page);
      await socket.drop(true);
      // The blip's length is the behaviour under test.
      await page.waitForTimeout(3_000);
      socket.restore();
      await echoes(page, "after-blip");
      expect(await seen()).toEqual([]);
    });

    /**
     * Past 10 s the page says it reconnects, once, small and outside the terminal, with nothing to press: it redials by
     * itself. Before 10 s it says nothing, and it says nothing again once the link is back.
     */
    test("an outage past 10 s shows one small indicator outside the terminal, never before, with nothing to press", async ({
      page,
    }) => {
      test.setTimeout(90_000);
      const socket = await routeHcSocket(page);
      const terminal = await openTerminal(page);
      const seen = await recordNotices(page);
      await socket.drop(true);
      const dropped = Date.now();
      const indicator = notice(page, INDICATOR).filter({ visible: true });
      await expect(indicator).toHaveCount(1, { timeout: SAID_AFTER_MS + 10_000 });
      expect(Date.now() - dropped).toBeGreaterThanOrEqual(SAID_AFTER_MS - 500);
      await expectSmallAndOutside(indicator, terminal);
      expect((await seen()).every((text) => INDICATOR.test(text))).toBe(true);
      socket.restore();
      await expect(notice(page, ANY_NOTICE)).toHaveCount(0, { timeout: 20_000 });
      await echoes(page, "after-outage");
    });
  });
}

test.describe("desktop", () => {
  test.describe("a host across the network", () => {
    let host: FakeRelayHost;
    test.beforeAll(async () => {
      test.setTimeout(60_000);
      host = await startFakeRelayHost({ machine: true });
    });
    test.afterAll(async () => host.stop());

    test("offline past 10 s is said small in the status bar with nothing to press, and no machine still shows connected (#475, #476)", async ({
      page,
      context,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await pairAcrossTheNetwork(page, host);
      await page.goto("/");
      await expect(onlineDot(page).first()).toBeVisible({ timeout: 20_000 });
      await context.setOffline(true);
      const bar = page.getByRole("contentinfo");
      const offline = bar.getByRole("status").filter({ hasText: OFFLINE });
      await expect(offline).toBeVisible({ timeout: SAID_AFTER_MS + 5_000 });
      await expect(offline).toHaveAttribute("title", "Offline. Reconnects when the network is back.");
      await expect(bar.getByRole("button", { name: "Try again" })).toHaveCount(0);
      await expect(onlineDot(page)).toHaveCount(0);
      await context.setOffline(false);
      await expect(notice(page, OFFLINE)).toHaveCount(0, { timeout: 5_000 });
      await expect(onlineDot(page).first()).toBeVisible({ timeout: 20_000 });
    });

    test("with no network New tab waits and a press starts nothing, also once the network is back (#5085)", async ({
      page,
      context,
    }) => {
      test.setTimeout(90_000);
      await pairAcrossTheNetwork(page, host);
      await page.goto("/");
      const newTab = page.getByRole("button", { name: "New tab", exact: true });
      const tabs = page.getByRole("tablist").first().getByRole("tab");
      await expect(newTab).toBeEnabled({ timeout: 20_000 });
      await expect(onlineDot(page).first()).toBeVisible({ timeout: 20_000 });
      const connected = page.locator("[data-connected]");
      const start = page.getByRole("button", { name: "Start a terminal", exact: true });
      await expect(start).toBeEnabled();
      await expect(connected).toBeVisible();
      const before = await tabs.count();
      // The socket stays open: only the browser knows that nothing can be reached.
      await context.setOffline(true);
      await expect(newTab).toHaveAttribute("aria-disabled", "true");
      await expect(start).toHaveAttribute("aria-disabled", "true");
      await newTab.click({ force: true });
      await expect(page.getByRole("heading", { name: /^Not connected to / })).toBeVisible();
      // Well before the notice, which stays quiet for 10 s: nothing claims a live line beside that reason (#5135).
      await expect(connected).toHaveCount(0);
      await expect(notice(page, /Offline|Reconnecting/)).toHaveCount(0);
      await context.setOffline(false);
      await expect(newTab).toBeEnabled({ timeout: 20_000 });
      await expect(connected).toBeVisible();
      await pressNewTab(newTab);
      await expect(tabs).toHaveCount(before + 1, { timeout: 20_000 });
      await page.reload();
      await expect(tabs).toHaveCount(before + 1, { timeout: 20_000 });
    });
  });

  test("a link to this computer is never called Offline while the OS reports no network", async ({ page }) => {
    await page.goto("/");
    await openNewTerminal(page);
    // Wi-Fi off: navigator.onLine turns false and `offline` fires, while 127.0.0.1 keeps answering.
    await osOnline(page, false);
    await echoes(page, "loopback-still-works");
    await expect(notice(page, /Offline|Reconnecting/)).toHaveCount(0);
  });

  test("with the OS offline, a link to this computer that really drops says Reconnecting, never Offline, and clears on online", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const socket = await routeHcSocket(page);
    await page.goto("/");
    await openNewTerminal(page);
    const opened = socket.opened();
    await osOnline(page, false);
    await socket.drop(true);
    // Seven refused attempts leave the next one 10 s away; past the notice's delay it says Reconnecting, never Offline.
    await expect.poll(socket.refused, { timeout: 30_000 }).toBeGreaterThanOrEqual(7);
    await expect(notice(page, /Reconnecting in ([1-9]|10) s|Reconnecting…/)).toBeVisible({ timeout: 15_000 });
    await expect(notice(page, OFFLINE)).toHaveCount(0);
    socket.restore();
    await osOnline(page, true);
    await expect(notice(page, RECONNECTING)).toHaveCount(0, { timeout: 3_000 });
    expect(socket.opened() - opened).toBe(1);
    await echoes(page, "loopback-back");
  });

  test("back online, a reconnect waiting out its longest back-off starts at once, on one new socket", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const socket = await routeHcSocket(page);
    await page.goto("/");
    await openNewTerminal(page);
    const opened = socket.opened();
    await socket.drop(true);
    // Seven refused attempts (0.25 x 3 + 0.5 + 1 + 2 + 5 s) leave the next one 10 s away.
    await expect.poll(socket.refused, { timeout: 30_000 }).toBeGreaterThanOrEqual(7);
    socket.restore();
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(notice(page, RECONNECTING)).toHaveCount(0, { timeout: 3_000 });
    expect(socket.opened() - opened).toBe(1);
    await echoes(page, "back-at-once");
  });

  test("a link that goes silent past the heartbeat budget is closed and reconnected", async ({ page }) => {
    // Three missed core heartbeats (15 s apart) are the budget; the wait is the behaviour under test.
    test.setTimeout(150_000);
    const socket = await routeHcSocket(page);
    await page.goto("/");
    await openNewTerminal(page);
    const opened = socket.opened();
    // No reset, no close: every frame from the host stops, as when Wi-Fi goes away under an open socket.
    const release = socket.holdFromHost("");
    await expect(notice(page, RECONNECTING)).toBeVisible({ timeout: 75_000 });
    release();
    await expect.poll(socket.opened, { timeout: 20_000 }).toBeGreaterThan(opened);
    await expect(notice(page, RECONNECTING)).toHaveCount(0, { timeout: 20_000 });
    await echoes(page, "after-silence");
  });
});

async function openPhoneTerminal(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Back to agents" })).toBeVisible();
}

test.describe("phone", () => {
  test.use({ ...phone });

  test.describe("a host across the network", () => {
    let host: FakeRelayHost;
    test.beforeAll(async () => {
      test.setTimeout(60_000);
      host = await startFakeRelayHost({ machine: true });
    });
    test.afterAll(async () => host.stop());

    test("offline, the phone's list says so in one line with nothing to press, and no machine still shows connected (#475, #476)", async ({
      page,
      context,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await pairAcrossTheNetwork(page, host);
      // The machines are the phone's Spaces tab (mobile nav phase 3).
      await page.goto("/?v=spaces");
      await expect(page.getByRole("heading", { level: 1, name: "Spaces" })).toBeVisible({ timeout: 20_000 });
      await expect(onlineDot(page).first()).toBeVisible({ timeout: 20_000 });
      await context.setOffline(true);
      const line = notice(page, OFFLINE).filter({ visible: true }).first();
      await expect(line).toBeVisible({ timeout: SAID_AFTER_MS + 5_000 });
      // One line under the header, its words never wrapped.
      expect((await line.boundingBox())?.height ?? Infinity).toBeLessThanOrEqual(40);
      expect(await line.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      await expect(page.getByRole("button", { name: "Try again" }).filter({ visible: true })).toHaveCount(0);
      await expect(onlineDot(page)).toHaveCount(0);
      await context.setOffline(false);
    });

    for (const width of [390, 320]) {
      test(`at ${width} px the phone terminal says Offline in its header line with nothing to press, and its sheet has the whole sentence (#2853)`, async ({
        page,
        context,
      }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width, height: 800 });
        await pairAcrossTheNetwork(page, host);
        await openPhoneTerminal(page);
        await context.setOffline(true);
        const line = page.locator("header [data-header-offline]");
        await expect(line.locator("[data-terminal-line-label]")).toHaveText("Offline", {
          timeout: SAID_AFTER_MS + 5_000,
        });
        await expect(line.locator("[data-terminal-line-action]")).toHaveCount(0);
        await line.getByRole("button", { name: /details$/ }).click();
        // The whole sentence is read in the sheet, wrapped, not cut behind an ellipsis.
        const detail = page.getByRole("dialog").locator("[data-terminal-line-detail]");
        await expect(detail).toHaveText("Offline. Reconnects when the network is back.");
        expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await context.setOffline(false);
      });
    }
  });
});
