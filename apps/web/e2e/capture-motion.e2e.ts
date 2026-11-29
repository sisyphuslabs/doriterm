// Motion QA captures (#3024): every screen transition and panel motion, played once at full speed with a per-frame
// trace and once with every frame it paints kept, for a slowed replay. CAPTURE=1 bunx playwright test capture-motion
// Output: $MOTION_OUT (default test-results/motion)/<case>.json (trace), <case>/NNN.png (every painted frame) and
// <case>-frames.json (each frame's time and the action's).
import type { Browser, BrowserContext, Page, ViewportSize } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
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

    // Every frame the page paints at full speed, with its time, for a slowed replay:
    // slowing the animations instead would leave real-time timers (a picture's removal, a delayed hide) at full speed.
    const shot = await browser.newContext(options);
    const shotPage = await connectedPage(shot);
    await motion.setup(shotPage);
    const frames: { readonly data: string; readonly t: number }[] = [];
    const cdp = await shot.newCDPSession(shotPage);
    cdp.on("Page.screencastFrame", (frame) => {
      frames.push({ data: frame.data, t: frame.metadata.timestamp ?? 0 });
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
    });
    await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    await shotPage.waitForTimeout(200);
    const actAt = Date.now() / 1000;
    await motion.act(shotPage);
    await shotPage.waitForTimeout(900);
    await cdp.send("Page.stopScreencast");
    await shot.close();
    const dir = join(OUT, motion.name);
    mkdirSync(dir, { recursive: true });
    frames.forEach((frame, i) =>
      writeFileSync(join(dir, `${String(i).padStart(3, "0")}.png`), Buffer.from(frame.data, "base64")),
    );
    writeFileSync(join(OUT, `${motion.name}-frames.json`), JSON.stringify({ actAt, times: frames.map((f) => f.t) }));
  });
}
