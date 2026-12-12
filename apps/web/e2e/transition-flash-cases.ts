import type { Page } from "@playwright/test";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { atRest } from "./at-rest.ts";
import { expect } from "./fixtures.ts";
import { ready } from "./motion-watch.ts";

// The transitions transition-flash.e2e.ts watches for a one-frame flash (#3332): how to reach the state before each,
// and how to play it.

export interface FlashCase {
  readonly name: string;
  /** Brings the page to the state just before the transition. */
  readonly setup: (page: Page) => Promise<void>;
  /** Plays the transition. */
  readonly act: (page: Page) => Promise<void>;
}

const sections = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name, exact: true });

const atRestAfter = async (page: Page, step: () => Promise<void>): Promise<void> => {
  await step();
  await atRest(page);
};

const phoneList = async (page: Page): Promise<void> => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await ready(page);
  await atRest(page);
};

const settings = async (page: Page): Promise<void> => {
  await phoneList(page);
  await atRestAfter(page, () => page.getByRole("link", { name: "Settings" }).first().click());
};

const appearance = async (page: Page): Promise<void> => {
  await settings(page);
  await atRestAfter(page, () => page.getByRole("button", { name: "Appearance", exact: true }).click());
};

const terminal = async (page: Page): Promise<void> => {
  await phoneList(page);
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
  await atRest(page);
};

/** A space's row in the Spaces section, by itself or under its machine's row when there are several machines. */
const spaceRow = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("button", { name: /\d+ tabs?$/ })
    .filter({ hasNotText: "connected" })
    .first();

/** A space with a terminal in it, opened from the Spaces section. */
const space = async (page: Page): Promise<void> => {
  await terminal(page);
  await atRestAfter(page, () => page.getByRole("button", { name: /^Back to / }).click());
  await atRestAfter(page, () => sections(page, "Spaces").click());
  await atRestAfter(page, () => spaceRow(page).click());
};

const inSpace = (name: string) => (page: Page) =>
  page.getByRole("navigation", { name: "This space" }).getByRole("button", { name, exact: true }).click();

export const PHONE_CASES: readonly FlashCase[] = [
  {
    name: "Settings sheet opens",
    setup: phoneList,
    act: (page) => page.getByRole("link", { name: "Settings" }).first().click(),
  },
  {
    name: "Settings sheet closes by Done",
    setup: settings,
    act: (page) => page.getByRole("button", { name: "Done, close settings" }).click(),
  },
  {
    name: "a Settings page is pushed",
    setup: settings,
    act: (page) => page.getByRole("button", { name: "Appearance", exact: true }).click(),
  },
  {
    name: "a Settings page goes back",
    setup: appearance,
    act: (page) => page.getByRole("button", { name: "Settings", exact: true }).click(),
  },
  {
    name: "the theme switches to light",
    setup: appearance,
    act: (page) => page.getByRole("group", { name: "Appearance" }).getByRole("button", { name: "Light" }).click(),
  },
  {
    name: "a terminal is pushed over the list",
    setup: phoneList,
    act: (page) => page.getByRole("banner").getByRole("button", { name: "New tab" }).click(),
  },
  {
    name: "a terminal goes back to the list",
    setup: terminal,
    act: (page) => page.getByRole("button", { name: /^Back to / }).click(),
  },
  { name: "the Spaces section", setup: phoneList, act: (page) => sections(page, "Spaces").click() },
  { name: "the Devices section", setup: phoneList, act: (page) => sections(page, "Devices").click() },
  {
    name: "a space is pushed",
    setup: async (page) => {
      await terminal(page);
      await atRestAfter(page, () => page.getByRole("button", { name: /^Back to / }).click());
      await atRestAfter(page, () => sections(page, "Spaces").click());
    },
    act: (page) => spaceRow(page).click(),
  },
  { name: "the space's Files tab", setup: space, act: inSpace("Files") },
  { name: "the space's Changes tab", setup: space, act: inSpace("Changes") },
  { name: "the space's Devices tab", setup: space, act: inSpace("Devices") },
  {
    name: "the space's Terminals tab",
    setup: async (page) => {
      await space(page);
      await atRestAfter(page, () => inSpace("Files")(page));
    },
    act: inSpace("Terminals"),
  },
  {
    name: "the command palette opens",
    setup: phoneList,
    act: (page) => page.getByRole("button", { name: "Command palette" }).first().click(),
  },
  {
    name: "the Connect a device sheet opens",
    setup: phoneList,
    act: (page) => page.getByRole("button", { name: "Connect a device" }).first().click(),
  },
];

let asking: AskingAgent | undefined;

/** Ends the agent the approval cases started; call after each test. */
export function endAskingAgent(): void {
  asking?.end();
  asking = undefined;
}

const askingAgentOpen = async (page: Page): Promise<void> => {
  const name = `flash-${crypto.randomUUID().slice(0, 6)}`;
  asking = startAskingAgent(name, "permission", "later");
  await phoneList(page);
  await page
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click({ timeout: 20_000 });
  await expect(page.locator(`[data-terminal="${asking.address}"]`)).toContainText("working", { timeout: 15_000 });
  await atRest(page);
};

const approvalCard = (page: Page) => page.locator(`[data-approval="${asking?.address ?? ""}"]`);

export const APPROVAL_CASES: readonly FlashCase[] = [
  {
    name: "an approval card comes in",
    setup: askingAgentOpen,
    act: async (page) => {
      asking?.ask();
      await expect(approvalCard(page)).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    name: "an approval card goes once answered",
    setup: async (page) => {
      await askingAgentOpen(page);
      asking?.ask();
      await expect(approvalCard(page)).toBeVisible({ timeout: 15_000 });
      await atRest(page);
    },
    act: (page) => approvalCard(page).getByRole("button").first().click(),
  },
];

const desktop = async (page: Page): Promise<void> => {
  await page.goto("/");
  await ready(page);
  await atRest(page);
};

export const TABLET_CASES: readonly FlashCase[] = [
  {
    name: "the iPad sidebar hides",
    setup: desktop,
    act: (page) =>
      page
        .getByRole("button", { name: /^(Hide|Show) sidebar$/ })
        .first()
        .click(),
  },
];

export const DESKTOP_CASES: readonly FlashCase[] = [
  {
    name: "a desktop tab switch",
    setup: async (page) => {
      await desktop(page);
      for (const count of [1, 2]) {
        // oxlint-disable-next-line no-await-in-loop -- the second tab opens after the first
        await page.getByRole("button", { name: "New tab" }).first().click();
        // oxlint-disable-next-line no-await-in-loop -- as above
        await page.getByRole("menuitem", { name: /^Terminal/ }).click();
        // oxlint-disable-next-line no-await-in-loop -- as above
        await expect(page.getByRole("tab")).toHaveCount(count, { timeout: 15_000 });
      }
      await atRest(page);
    },
    act: (page) => page.getByRole("tab").first().click(),
  },
  {
    name: "the desktop Settings dialog opens",
    setup: desktop,
    act: (page) => page.getByRole("link", { name: "Settings" }).first().click(),
  },
];
