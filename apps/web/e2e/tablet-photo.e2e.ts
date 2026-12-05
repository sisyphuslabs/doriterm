// An iPad in landscape as the design photo draws it (#3319): the terminal keys under the panes, typing into the focused
// pane, and the sidebar listing the agents (Needs you, Done, Working) above the spaces. A desktop keeps neither change.
import type { Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startIdleShell } from "./agents.ts";
import { hcOn } from "./machine-switch.ts";
import { expect, laidOutBox, openNewTerminal, test } from "./fixtures.ts";
import { keysBar } from "./phone-key-bar.ts";
import { stubSpeech } from "./speech-stub.ts";
import { specPdf } from "./viewer-files.ts";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });
const TAG = `tab-${Date.now().toString(36)}`;

/** A terminal that names its agent and state (OSC 7501), as the photo's rows do. */
const namedAgent = (name: string, app: string, state: string, space: string): string =>
  String(
    Reflect.get(
      JSON.parse(
        hcOn("host", [
          "run",
          "--bg",
          "--name",
          name,
          "--label",
          `space=${space}`,
          "--",
          "sh",
          "-c",
          `printf '\\033]7501;state=${state}:app=${app}\\033\\\\'; sleep 600; :`,
        ]),
      ) as object,
      "address",
    ),
  );

test.describe("an iPad in landscape, 1194x834", () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

  test("focusing a PDF beside a terminal keeps the split's height and disarms the terminal keys", async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), "tablet-focus-"));
    writeFileSync(join(folder, "spec.pdf"), specPdf(2));
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type(`cd '${folder}'`);
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Show inspector" }).click();
    await page.getByRole("treeitem", { name: /^spec\.pdf/ }).click();
    const viewer = page.getByRole("region", { name: "spec.pdf viewer" });
    await expect(viewer.locator("canvas").first()).toBeVisible();
    await terminal.tap({ position: { x: 40, y: 50 } });
    await expect(keysBar(page)).toBeVisible();
    const before = await laidOutBox(viewer);
    await viewer.locator('[data-slot="viewer-pdf"]').tap();
    await expect(page.locator('[data-pane-kind="viewer"][data-focused="true"]')).toBeVisible();
    expect(await laidOutBox(viewer)).toEqual(before);
    await expect(page.getByRole("button", { name: "Control C", exact: true })).toHaveCount(0);
  });

  test("the keys sit under the panes and type into the focused pane; the agents are listed above the spaces", async ({
    page,
  }) => {
    const shell = startIdleShell("host", `${TAG}-shell`);
    const waiting = namedAgent(`${TAG}-wait`, "omo", "blocked", "website");
    try {
      await page.goto("/");
      const agents = sidebar(page).getByRole("region", { name: "Agents" });
      const spaces = sidebar(page).getByRole("region", { name: "Spaces", exact: true });
      await expect(agents).toBeVisible({ timeout: 20_000 });
      await expect(spaces).toBeVisible();
      // Agents first, then Spaces under them (the photo's sidebar).
      expect((await laidOutBox(agents)).y).toBeLessThan((await laidOutBox(spaces)).y);
      // The compact row: the agent's chip, its name and age; its actions on a long press, no ⋯ drawn.
      const row = agents.getByRole("button", { name: new RegExp(`${TAG}-wait`) }).first();
      await expect(row).toContainText("omo");
      await expect(agents.getByRole("button", { name: `More for ${TAG}-wait` })).toHaveCount(0);

      await sidebar(page)
        .getByRole("button", { name: new RegExp(`${TAG}-shell`) })
        .first()
        .click();
      const bar = keysBar(page);
      await expect(bar).toBeVisible({ timeout: 15_000 });
      // Under the panes, as wide as they are: the sidebar keeps its own column.
      const [keys, main, side] = await Promise.all([
        laidOutBox(bar),
        laidOutBox(page.getByRole("main")),
        laidOutBox(sidebar(page)),
      ]);
      expect(keys.x).toBeGreaterThanOrEqual(side.x + side.width - 1);
      expect(keys.y + keys.height).toBeLessThanOrEqual(main.y + main.height + 1);

      // The photo's strip, and its line under the panes.
      await expect(bar.getByRole("button", { name: "Control Z", exact: true })).toBeVisible();
      await expect(bar.getByRole("button", { name: "Control L", exact: true })).toBeVisible();
      await expect(page.getByText("Key bar hides when a keyboard is attached")).toBeVisible();
      // A tap types into the focused pane: Control C reaches the shell, which echoes it.
      await bar.getByRole("button", { name: "Control C", exact: true }).tap();
      await expect(page.locator("[data-terminal] .term-row").filter({ hasText: /\^C/ }).first()).toBeVisible({
        timeout: 10_000,
      });
    } finally {
      endAgent("host", shell);
      endAgent("host", waiting);
    }
  });
});

test.describe("an iPad in landscape: the photo's chrome", () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

  test("no brand row or footer in the sidebar; the toggle leads the tab bar, search and ⋯ end it; the mic is plain", async ({
    page,
  }) => {
    await stubSpeech(page);
    const shell = startIdleShell("host", `${TAG}-chrome`);
    try {
      await page.goto("/");
      await expect(sidebar(page).getByRole("region", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
      await expect(sidebar(page).getByText("Doriterm", { exact: true })).toBeHidden();
      await expect(sidebar(page).getByRole("button", { name: "Devices" })).toHaveCount(0);
      await expect(sidebar(page).getByRole("link", { name: /^Settings/ })).toHaveCount(0);
      // The toggle sits in the tab bar, right of the sidebar, not over its lists.
      const [toggle, side] = [
        await laidOutBox(page.getByRole("button", { name: "Hide sidebar" })),
        await laidOutBox(sidebar(page)),
      ];
      expect(toggle.x).toBeGreaterThanOrEqual(side.x + side.width - 1);
      await expect(page.getByRole("button", { name: "Command palette" })).toBeVisible();
      // ⋯ holds what the footer held.
      await page.getByRole("button", { name: "More", exact: true }).click();
      // The photo's bar draws no split or inspector icons: they are in the menu, before what the footer held.
      await expect(page.getByRole("menuitem")).toContainText([
        "Split right",
        "Split down",
        "Devices",
        "Settings",
        "Connect a device",
      ]);
      await expect(page.getByRole("button", { name: "Split right" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      // With a speech engine the key bar's mic is the plain one, as in the photo.
      await sidebar(page)
        .getByRole("button", { name: new RegExp(`${TAG}-chrome`) })
        .first()
        .click();
      await expect(keysBar(page).getByRole("button", { name: /^Dictate into / })).toBeVisible({ timeout: 15_000 });
    } finally {
      endAgent("host", shell);
    }
  });
});

test.describe("capture: an iPad in landscape beside the design photo", () => {
  test.use({
    viewport: { width: 1194, height: 834 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    serviceWorkers: "block",
  });

  test("Night (#3319)", async ({ page }, info) => {
    test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
    // CAPTURE=1 runs the harness's demo scene (deploy waiting, tests done, review working), the photo's own.
    const appearance = { mode: "dark", dark: "night", light: "day", custom: [] };
    await page.addInitScript((value) => localStorage.setItem("doriface.appearance", value), JSON.stringify(appearance));
    {
      await page.goto("/");
      await sidebar(page)
        .getByRole("button", { name: /^Needs you, / })
        .first()
        .click({ timeout: 20_000 });
      await expect(keysBar(page)).toBeVisible({ timeout: 15_000 });
      // Finite animations shown at their end and looping ones (a working agent's spinner) stopped, as a still photo.
      await page.screenshot({ path: info.outputPath("ipad-landscape-1194-night.png"), animations: "disabled" });
    }
  });
});

test.describe("a desktop with a mouse, 1440x900", () => {
  test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });

  test("keeps Spaces above the agents and draws no terminal keys", async ({ page }) => {
    const shell = startIdleShell("host", `${TAG}-desk`);
    try {
      await page.goto("/");
      const agents = sidebar(page).getByRole("region", { name: "Agents" });
      const spaces = sidebar(page).getByRole("region", { name: "Spaces", exact: true });
      await expect(agents).toBeVisible({ timeout: 20_000 });
      expect((await laidOutBox(spaces)).y).toBeLessThan((await laidOutBox(agents)).y);
      await sidebar(page)
        .getByRole("button", { name: new RegExp(`${TAG}-desk`) })
        .first()
        .click();
      await expect(page.locator("[data-terminal]").first()).toBeVisible({ timeout: 15_000 });
      await expect(keysBar(page)).toHaveCount(0);
    } finally {
      endAgent("host", shell);
    }
  });
});
