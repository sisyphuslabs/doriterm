// An iPad in landscape keeps PC-parity sidebar (Spaces above Agents/Needs you, full header & footer) while offering
// the touch terminal keys under the panes when no external keyboard is attached. A desktop keeps neither change.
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
    // Hardware typing auto-hides the touch keybar; re-show via the status bar toggle to test PDF focus disarming it.
    await page.getByRole("button", { name: "Show key bar", exact: true }).click();
    await page.getByRole("button", { name: "Show inspector", exact: true }).click();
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

  test("keeps PC-parity Spaces above Agents; touch keys sit under the panes and type into the focused pane", async ({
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
      // PC-parity hierarchy: Spaces on top, divider, Agents (Needs you / Done / Working / Idle) below.
      expect((await laidOutBox(spaces)).y).toBeLessThan((await laidOutBox(agents)).y);
      await expect(sidebar(page).getByRole("separator", { name: "Resize Spaces and Agents" })).toBeVisible();

      await sidebar(page)
        .getByRole("button", { name: new RegExp(`${TAG}-shell`) })
        .first()
        .click();
      const bar = keysBar(page);
      await expect(bar).toBeVisible({ timeout: 15_000 });
      const [keys, main, side] = await Promise.all([
        laidOutBox(bar),
        laidOutBox(page.getByRole("main")),
        laidOutBox(sidebar(page)),
      ]);
      expect(keys.x).toBeGreaterThanOrEqual(side.x + side.width - 1);
      expect(keys.y + keys.height).toBeLessThanOrEqual(main.y + main.height + 1);

      await expect(bar.getByRole("button", { name: "Control Z", exact: true })).toBeVisible();
      await expect(bar.getByRole("button", { name: "Control L", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Hide key bar", exact: true })).toBeVisible();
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

test.describe("an iPad in landscape: PC-parity sidebar chrome", () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

  test("keeps sidebar header, footer, and top-bar layout controls matching desktop; mic sits in key bar when shown", async ({
    page,
  }) => {
    await stubSpeech(page);
    const shell = startIdleShell("host", `${TAG}-chrome`);
    try {
      await page.goto("/");
      await expect(sidebar(page).getByRole("region", { name: "Spaces", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(sidebar(page).getByRole("button", { name: "Command palette" })).toBeVisible();
      await expect(sidebar(page).getByRole("button", { name: /^Devices/ })).toBeVisible();
      await expect(sidebar(page).getByRole("link", { name: /^Settings/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Split right", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Show inspector", exact: true })).toBeVisible();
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
