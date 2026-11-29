// Motion QA captures (#3024): every screen transition and panel motion, played once at full speed with a per-frame
// trace and once at a tenth of the speed on video. CAPTURE=1 bunx playwright test capture-motion
// Output: $MOTION_OUT (default test-results/motion)/<case>.json (trace) and <case>-slow.webm.
import type { Browser, BrowserContext, Page, ViewportSize } from "@playwright/test";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { clearLayouts } from "./layout-doc.ts";
import { pinFonts } from "./pinned-fonts.ts";
import { expect, test } from "./fixtures.ts";
import { ready } from "./motion-watch.ts";
import { startTrace, stopTrace, summarize } from "./motion-trace.ts";
import { key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ serviceWorkers: "block" });

const OUT = process.env["MOTION_OUT"] ?? join(import.meta.dirname, "../test-results/motion");
mkdirSync(OUT, { recursive: true });

interface Case {
  readonly name: string;
  readonly context: Parameters<Browser["newContext"]>[0] & { readonly viewport: ViewportSize };
  readonly watch: readonly string[];
  /** Brings the page to the state just before the motion. */
  readonly setup: (page: Page) => Promise<void>;
  /** Plays the motion. */
  readonly act: (page: Page) => Promise<void>;
}

const PHONE_CONTEXT = { ...PHONE };
const TABLET = { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const DESKTOP = { viewport: { width: 1440, height: 900 } };

const phoneList = async (page: Page): Promise<void> => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await ready(page);
  await atRest(page);
};
const desktop = async (page: Page): Promise<void> => {
  await page.goto("/");
  await ready(page);
  await atRest(page);
};

const CASES: readonly Case[] = [
  {
    name: "phone-push-terminal",
    context: PHONE_CONTEXT,
    watch: [".h-dvh > .motion-arrive", "h1"],
    setup: phoneList,
    act: async (page) => page.getByRole("banner").getByRole("button", { name: "New tab" }).click(),
  },
  {
    name: "phone-back",
    context: PHONE_CONTEXT,
    watch: ["[data-leaving]", "h1"],
    setup: async (page) => void (await openPhoneTerminal(page)),
    act: async (page) => page.getByRole("button", { name: "Back to agents" }).click(),
  },
  {
    name: "phone-keyboard-hide",
    context: PHONE_CONTEXT,
    watch: ['[role="toolbar"][aria-label="Terminal keys"]', "[data-terminal]"],
    setup: async (page) => void (await openPhoneTerminal(page)),
    act: async (page) => key(page, "Hide keyboard").click(),
  },
  {
    name: "phone-keyboard-show",
    context: PHONE_CONTEXT,
    watch: ['[role="toolbar"][aria-label="Terminal keys"]', "[data-terminal]"],
    setup: async (page) => {
      await openPhoneTerminal(page);
      await key(page, "Hide keyboard").click();
      await atRest(page);
    },
    act: async (page) => key(page, "Show keyboard").click(),
  },
  {
    name: "phone-session-sheet-open",
    context: PHONE_CONTEXT,
    watch: ['[role="dialog"]'],
    setup: async (page) => void (await openPhoneTerminal(page)),
    act: async (page) =>
      page
        .getByRole("banner")
        .getByRole("button", { name: /^Session actions for / })
        .click(),
  },
  {
    name: "phone-session-sheet-close",
    context: PHONE_CONTEXT,
    watch: ['[role="dialog"]'],
    setup: async (page) => {
      await openPhoneTerminal(page);
      await page
        .getByRole("banner")
        .getByRole("button", { name: /^Session actions for / })
        .click();
      await atRest(page);
    },
    act: async (page) => page.keyboard.press("Escape"),
  },
  {
    name: "phone-settings-push",
    context: PHONE_CONTEXT,
    watch: ["[data-settings-dialog]", "[data-settings-sheet]"],
    setup: phoneList,
    act: async (page) => page.getByRole("link", { name: "Settings" }).first().click(),
  },
  {
    name: "phone-settings-back",
    context: PHONE_CONTEXT,
    watch: ["[data-settings-sheet]", "[data-leaving]"],
    setup: async (page) => {
      await phoneList(page);
      await page.getByRole("link", { name: "Settings" }).first().click();
      await atRest(page);
    },
    act: async (page) => page.keyboard.press("Escape"),
  },
  {
    name: "tablet-drawer-open",
    context: TABLET,
    watch: ["[data-sidebar-drawer]"],
    setup: desktop,
    act: async (page) => page.getByRole("button", { name: "Show sidebar" }).click(),
  },
  {
    name: "tablet-drawer-close",
    context: TABLET,
    watch: ["[data-sidebar-drawer]", "[data-leaving]"],
    setup: async (page) => {
      await desktop(page);
      await page.getByRole("button", { name: "Show sidebar" }).click();
      await atRest(page);
    },
    act: async (page) => page.keyboard.press("Escape"),
  },
  {
    name: "desktop-sidebar-hide",
    context: DESKTOP,
    watch: ['aside[aria-label="Workspace"]', "[data-terminal]", '[role="tablist"]'],
    setup: desktop,
    act: async (page) => page.getByRole("button", { name: "Hide sidebar" }).first().click(),
  },
  {
    name: "desktop-sidebar-show",
    context: DESKTOP,
    watch: ['aside[aria-label="Workspace"]', "[data-terminal]", '[role="tablist"]'],
    setup: async (page) => {
      await desktop(page);
      await page.getByRole("button", { name: "Hide sidebar" }).first().click();
      await atRest(page);
    },
    act: async (page) => page.getByRole("button", { name: "Show sidebar" }).first().click(),
  },
  {
    name: "desktop-settings-open",
    context: DESKTOP,
    watch: ["[data-settings-dialog]"],
    setup: desktop,
    act: async (page) => page.getByRole("link", { name: "Settings" }).click(),
  },
  {
    name: "desktop-settings-close",
    context: DESKTOP,
    watch: ["[data-settings-dialog]", "[data-leaving]"],
    setup: async (page) => {
      await desktop(page);
      await page.getByRole("link", { name: "Settings" }).click();
      await atRest(page);
    },
    act: async (page) => page.keyboard.press("Escape"),
  },
  {
    name: "desktop-new-tab",
    context: DESKTOP,
    watch: ['[role="tab"]:last-of-type', "[data-terminal]"],
    setup: desktop,
    act: async (page) => page.getByRole("button", { name: "New tab" }).first().click(),
  },
];

const only = process.env["MOTION_CASES"]?.split(",");

/** A page connected to this worker's e2e host, as the `page` fixture makes one. */
const connectedPage = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage();
  await pinFonts(page);
  const settings = { mode: "loopback", relayUrl: "", directUrl: "", hostId: "", token: E2E_TOKEN };
  const loopbackUrl = `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`;
  await page.addInitScript(
    (value) => localStorage.setItem("doriface.connection", value),
    JSON.stringify({ ...settings, loopbackUrl }),
  );
  clearLayouts();
  return page;
};

for (const motion of CASES.filter((c) => only === undefined || only.includes(c.name))) {
  test(motion.name, async ({ browser }) => {
    test.setTimeout(120_000);
    const baseURL = test.info().project.use.baseURL;
    const options = { ...motion.context, ...(baseURL === undefined ? {} : { baseURL }) };
    // Full speed with the per-frame trace.
    const fast = await browser.newContext(options);
    const page = await connectedPage(fast);
    await motion.setup(page);
    await startTrace(page, motion.watch);
    await motion.act(page);
    const trace = await stopTrace(page);
    writeFileSync(
      join(OUT, `${motion.name}.json`),
      JSON.stringify({ summary: summarize(trace, motion.watch), trace }, null, 1),
    );
    await fast.close();

    // A tenth of the speed on video: every CSS transition and script animation runs at 0.1x.
    const slow = await browser.newContext({
      ...options,
      recordVideo: { dir: join(OUT, ".video"), size: motion.context.viewport },
    });
    const slowPage = await connectedPage(slow);
    const recording = Date.now();
    await motion.setup(slowPage);
    const cdp = await slow.newCDPSession(slowPage);
    await cdp.send("Animation.enable");
    await slowPage.waitForTimeout(400);
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    const actAt = (Date.now() - recording) / 1000;
    await motion.act(slowPage);
    await slowPage.waitForTimeout(4_500);
    const video = slowPage.video();
    await slow.close();
    if (video !== null) renameSync(await video.path(), join(OUT, `${motion.name}-slow.webm`));
    writeFileSync(join(OUT, `${motion.name}-slow.json`), JSON.stringify({ actAt }));
  });
}
