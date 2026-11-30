import type { Browser, Page, ViewportSize } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect } from "./fixtures.ts";
import { ready } from "./motion-watch.ts";
import { key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { swipe } from "./touch-swipe.ts";

// The motions capture-motion.e2e.ts records: how to reach the state before each, and how to play it.

export interface Case {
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

export const CASES: readonly Case[] = [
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
    name: "phone-edge-swipe-back",
    context: PHONE_CONTEXT,
    watch: [".motion-push", "[data-leaving]"],
    setup: async (page) => void (await openPhoneTerminal(page)),
    act: async (page) => swipe(page, 4, 300, 450),
  },
  {
    name: "phone-sheet-drag-dismiss",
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
    act: async (page) => {
      const box = await page.getByRole("dialog").boundingBox();
      const top = (box?.y ?? 400) + 24;
      await swipe(page, 120, 120, 300, 10, top, top + 260);
    },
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
