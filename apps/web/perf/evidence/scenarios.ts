import type { Page } from "@playwright/test";
import { atRest } from "../../e2e/at-rest.ts";
import { expect } from "../../e2e/fixtures.ts";
import { key, openPhoneTerminal } from "../../e2e/phone-key-bar.ts";

// The interactions the evidence kit records (record.ts): how to reach the state before each, and the commands that play
// it, each at a fixed time on the capture's timeline (timeline.ts), so a command given mid-motion lands on the same frame
// in both builds.

export interface Step {
  /** When the command is given, in ms after the capture starts. */
  readonly at: number;
  readonly run: (page: Page) => Promise<void>;
}

export interface Scenario {
  readonly name: string;
  readonly what: string;
  readonly context: {
    readonly viewport: { readonly width: number; readonly height: number };
    readonly deviceScaleFactor: number;
    readonly isMobile: boolean;
    readonly hasTouch: boolean;
  };
  /** The element whose drawn box is traced frame by frame (the strip's Δ px and the jump check read it). */
  readonly watch: string;
  readonly setup: (page: Page) => Promise<void>;
  readonly steps: readonly Step[];
  /** How long the capture runs, in ms. */
  readonly duration: number;
}

/** The phone profile of #3459: an iPhone-sized page at three device pixels per CSS pixel. */
const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const INPUT_CARD = '[role="group"][aria-label="Input card"]';

const phoneTerminal = async (page: Page): Promise<void> => {
  await openPhoneTerminal(page, PHONE.viewport.width);
  await page.setViewportSize(PHONE.viewport);
  await atRest(page);
};

const toggleInputCard = async (page: Page): Promise<void> => key(page, "Type in a field").click();

/**
 * A pane arriving as a tab (tab-arrive-from.ts) travels from the pane's corner into the strip on --duration-split and
 * --ease-enter, read from the build's own stylesheet with their units (a production build writes 240ms as .24s).
 * Dragging a real pane onto the strip on a held timeline is not reliable, so a tab-sized stand-in plays the same
 * keyframes over the same 300 px.
 */
const arriveAsTab = async (page: Page): Promise<void> =>
  page.evaluate(() => {
    const tab = document.createElement("div");
    tab.dataset["evidenceTab"] = "";
    tab.textContent = "New tab";
    tab.style.cssText =
      "position:fixed;left:24px;top:120px;z-index:99;padding:6px 10px;border-radius:7px;font:13px system-ui;" +
      "background:var(--color-card,#fff);color:var(--color-foreground,#000);border:1px solid var(--color-border,#888)";
    document.body.append(tab);
    const tokens = getComputedStyle(document.documentElement);
    const split = tokens.getPropertyValue("--duration-split").trim();
    tab.animate(
      [
        { transform: "translate(0px, 300px)", opacity: 0.4 },
        { transform: "none", opacity: 1 },
      ],
      {
        duration: Number.parseFloat(split) * (split.endsWith("ms") ? 1 : 1000),
        easing: tokens.getPropertyValue("--ease-enter").trim(),
      },
    );
  });

/** The phone's Agents list at rest, with an Animation style stored first when one is named (Settings > Appearance). */
const phoneList =
  (motion?: "snappy" | "natural" | "off") =>
  async (page: Page): Promise<void> => {
    if (motion !== undefined)
      await page.addInitScript((style) => {
        const stored = JSON.parse(localStorage.getItem("doriface.appearance") ?? "{}") as Record<string, unknown>;
        localStorage.setItem("doriface.appearance", JSON.stringify({ ...stored, motion: style }));
      }, motion);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
    await atRest(page);
  };

const pushTerminal = async (page: Page): Promise<void> =>
  page.getByRole("banner").getByRole("button", { name: "New tab" }).click();

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "phone-push",
    what: "a terminal pushed over the phone's Agents list (the screen spring)",
    context: PHONE,
    watch: ".motion-push",
    setup: phoneList(),
    steps: [{ at: 0, run: pushTerminal }],
    duration: 700,
  },
  {
    name: "phone-push-snappy",
    what: "the same push with Animation set to Snappy (a build without the setting plays Natural)",
    context: PHONE,
    watch: ".motion-push",
    setup: phoneList("snappy"),
    steps: [{ at: 0, run: pushTerminal }],
    duration: 700,
  },
  {
    name: "phone-input-card",
    what: "the phone's Input card arriving (--duration-card, --ease-enter, from 8 px below)",
    context: PHONE,
    watch: INPUT_CARD,
    setup: phoneTerminal,
    steps: [{ at: 0, run: toggleInputCard }],
    duration: 300,
  },
  {
    name: "phone-input-card-retarget",
    what: "the Input card opened, then closed again 100 ms into its arrival",
    context: PHONE,
    watch: INPUT_CARD,
    setup: phoneTerminal,
    steps: [
      { at: 0, run: toggleInputCard },
      { at: 100, run: toggleInputCard },
    ],
    duration: 300,
  },
  {
    name: "phone-tab-arrive",
    what: "a pane arriving as a tab: 300 px on --duration-split and --ease-enter (tab-sized stand-in)",
    context: PHONE,
    watch: "[data-evidence-tab]",
    setup: async (page) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
      await atRest(page);
    },
    steps: [{ at: 0, run: arriveAsTab }],
    duration: 300,
  },
];
