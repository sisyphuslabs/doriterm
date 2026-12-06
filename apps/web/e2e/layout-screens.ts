// The layout spec's screens: each opens one state of the app with the layout host's long names on the page.
import type { Page } from "@playwright/test";
import { pickFile } from "./file-input";
import { atRest } from "./at-rest.ts";
import { BAD_LINK, fakeRelay, PAIR_LINK, PAIRING_SETTINGS } from "./capture-relay.ts";
import { E2E_LAYOUT_PORT, E2E_TOKEN } from "./config.ts";
import { expect } from "./fixtures.ts";
import { setCoreDoc } from "./core-doc.ts";
import { LAYOUT_DOC, treeNode } from "./layout-doc.ts";
import { LAYOUT_MACHINE, LAYOUT_TERMINALS, UNBROKEN } from "./layout-seed.ts";
import { openSettingsSection } from "./settings-sections.ts";

/** A title as a regular expression that matches it literally. */
const literal = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const STARTS = {
  layout: {
    mode: "loopback",
    relayUrl: "",
    directUrl: "",
    hostId: "",
    loopbackUrl: `ws://127.0.0.1:${E2E_LAYOUT_PORT}/v1/hc`,
    token: E2E_TOKEN,
  },
  unreachable: {
    mode: "loopback",
    relayUrl: "",
    directUrl: "",
    hostId: "",
    loopbackUrl: `ws://127.0.0.1:9/v1/hc/${UNBROKEN}`,
    token: E2E_TOKEN,
  },
  pairing: PAIRING_SETTINGS,
  none: null,
} as const;

export interface Screen {
  readonly name: string;
  readonly start: keyof typeof STARTS;
  /** Only on the desktop shell (wide) or the phone shell (narrow). */
  readonly only?: "wide" | "narrow";
  readonly storageFails?: true;
  readonly open: (page: Page, narrow: boolean) => Promise<unknown>;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A tab of one pane showing `terminal`, as the layout document holds it. */
const layoutTab = (id: string, terminal: string) => ({
  id,
  name: "",
  root: { children: [treeNode({ pane: `p-${id}`, terminal })], id, type: "row" },
});
/** A layout document of one space holding `tabs`. */
const layoutDoc = (tabs: readonly unknown[]) => ({ spaces: [{ folder: "", id: "spc-layout", name: "", tabs }] });

const row = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(escape(title)) }).first();

async function workspace(page: Page, narrow: boolean): Promise<void> {
  await page.goto("/");
  if (narrow) await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  else await expect(page.getByRole("contentinfo").getByText(/^\d+ terminals?\b/)).toBeVisible({ timeout: 20_000 });
  await expect(row(page, "remote-terraform-plan-runner-001")).toBeVisible({ timeout: 20_000 });
}

async function section(page: Page, label: string): Promise<void> {
  await page.goto("/settings");
  // A phone opens on the list of sections (#2914); wide, the section is a button in the navigation.
  await openSettingsSection(page, label);
}

// The import dialog by its own title: wide, Settings is a dialog too, so a bare dialog role is already visible before
// the file is read and the import dialog opens.
async function choose(page: Page, button: string, title: string, text: string): Promise<void> {
  await pickFile(page, button, "config", text);
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
}

const LONG_VALUE = `${UNBROKEN}${UNBROKEN}`;

export const SCREENS: readonly Screen[] = [
  { name: "first-run", start: "none", open: (page) => page.goto("/") },
  { name: "pair", start: "pairing", open: (page) => page.goto("/pair") },
  {
    name: "pair-code-error",
    start: "pairing",
    open: async (page) => {
      await page.goto("/pair");
      await page.getByLabel("Invite link or code").fill(LONG_VALUE);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByText("Paste an invite link or enter its 8-character code.")).toBeVisible();
    },
  },
  { name: "pair-verify", start: "pairing", open: (page) => page.goto(PAIR_LINK) },
  { name: "pair-link-invalid", start: "pairing", open: (page) => page.goto(BAD_LINK) },
  {
    name: "pair-refused",
    start: "pairing",
    open: async (page) => {
      await fakeRelay(page, 4429);
      await page.goto(PAIR_LINK);
      await page.getByRole("button", { name: "They match" }).click();
      await expect(page.getByText("Pairing did not finish")).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    name: "unreachable",
    start: "unreachable",
    open: async (page) => {
      await page.goto("/");
      await expect(page.getByText("Cannot reach your host")).toBeVisible({ timeout: 20_000 });
    },
  },
  {
    name: "unreachable-settings",
    start: "unreachable",
    open: (page) => section(page, "This device"),
  },
  { name: "workspace", start: "layout", open: workspace },
  {
    name: "tabs-split",
    start: "layout",
    only: "wide",
    open: async (page) => {
      // Every seeded terminal open as a tab, written to the layout documents before the page loads, the way another
      // device would have left them: opening each by a click mounts a terminal and writes the document on a page that
      // can be starved for seconds. The layout host starts its terminals in order on a fresh core (runSeeds), so they
      // are t1, t2, ... there and on its added machine. An unnamed tab reads its agent's title or its command's given
      // name, else its number (#1541, #2670), and a title cut short carries the whole of it as a tooltip.
      const local = LAYOUT_TERMINALS.map((_, index) => layoutTab(`tb-${index + 1}`, `t${index + 1}`));
      setCoreDoc(LAYOUT_DOC, layoutDoc(local), undefined, "layout");
      setCoreDoc(LAYOUT_DOC, layoutDoc([layoutTab("tb-remote", "t1")]), LAYOUT_MACHINE, "layout");
      await workspace(page, false);
      // The strip shows one space's tabs (#404): this machine's, every one of its terminals; the added machine's tab is
      // in a space of its own.
      const tabs = page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
      await expect(tabs).toHaveCount(LAYOUT_TERMINALS.length, { timeout: 20_000 });
      // An unnamed tab reads its agent's title (#1541), else the name its command was started with (#2670), else its
      // place: an agent is a terminal that reports OSC 7501.
      await expect(tabs).toHaveText(
        LAYOUT_TERMINALS.map((each, index) =>
          each.seed.argv.join(" ").includes("7501") || each.seed.args.includes("--name")
            ? new RegExp(`^${literal(each.title)}`)
            : new RegExp(`^${index + 1}(?!\\d)`),
        ),
      );
      await tabs.last().click();
      await page.getByRole("button", { name: "Split right" }).click();
      await expect(page.locator("[data-terminal]:visible")).toHaveCount(2);
      // The split moves the panes (#3459 U2) and holds the terminals' grids until it lands; they refit two frames on.
      await atRest(page);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    },
  },
  {
    name: "terminal",
    start: "layout",
    open: async (page, narrow) => {
      await workspace(page, narrow);
      await row(page, LAYOUT_TERMINALS[1]?.title ?? "").click();
      await expect(page.locator("[data-terminal]:visible").first()).toContainText("$", { timeout: 15_000 });
    },
  },
  {
    name: "machine-terminal",
    start: "layout",
    open: async (page, narrow) => {
      await workspace(page, narrow);
      await row(page, "remote-terraform-plan-runner-001").click();
      await expect(page.locator("[data-terminal]:visible").first()).toContainText("$", { timeout: 15_000 });
    },
  },
  {
    name: "palette",
    start: "layout",
    open: async (page, narrow) => {
      await workspace(page, narrow);
      await page.getByRole("button", { name: "Command palette" }).first().click();
      await expect(page.getByRole("combobox", { name: "Command" })).toBeFocused();
    },
  },
  ...(["This device", "Machines", "Appearance", "Terminal", "Keybindings", "Voice input"] as const).map(
    (label): Screen => ({
      name: `settings-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      start: "layout",
      open: (page) => section(page, label),
    }),
  ),
  {
    name: "settings-storage-error",
    start: "layout",
    storageFails: true,
    open: async (page) => {
      await section(page, "Keybindings");
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "dialog-import-config",
    start: "layout",
    open: async (page) => {
      await section(page, "Terminal");
      await choose(
        page,
        "Import Ghostty config…",
        "Import this Ghostty config?",
        `font-family = ${LONG_VALUE}\n${UNBROKEN} = 1\ncursor-style = ${UNBROKEN}\n`,
      );
    },
  },
  {
    name: "dialog-import-keybinds",
    start: "layout",
    open: async (page) => {
      await section(page, "Keybindings");
      await choose(
        page,
        "Import keybinds…",
        "Import these keybindings?",
        `keybind = ctrl+shift+t=new_tab\nkeybind = ${LONG_VALUE}\n`,
      );
    },
  },
];
