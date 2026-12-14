// PR 1: iPad UX PC-parity Spaces/Needs-you rail, external keyboard auto-hide, and zero-overlap Split View drawers.
import type { Page } from "@playwright/test";
import { endAgent, startIdleShell } from "./agents.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { fold } from "./fold.ts";
import { hcOn } from "./machine-switch.ts";
import { keysBar } from "./phone-key-bar.ts";

const TAG = `ipad1-${Date.now().toString(36)}`;
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });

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

test.describe("iPad UX PR 1: PC-parity Spaces, external keyboard detection, and Split View", () => {
  test.use({ hasTouch: true, isMobile: true, serviceWorkers: "block" });

  test("landscape 1180x820: PC-parity Spaces/Needs-you, hardware keydown auto-hides keybar, manual toggle & soft-keyboard restore work", async ({
    page,
  }) => {
    const shell = startIdleShell("host", `${TAG}-shell`);
    const waiting = namedAgent(`${TAG}-deploy`, "omo", "blocked", "website");
    try {
      await fold(page, { width: 1180, height: 820 });
      await page.goto("/");
      const spaces = sidebar(page).getByRole("region", { name: "Spaces", exact: true });
      const agents = sidebar(page).getByRole("region", { name: "Agents" });
      await expect(spaces).toBeVisible({ timeout: 20_000 });
      await expect(agents).toBeVisible();
      expect((await laidOutBox(spaces)).y).toBeLessThan((await laidOutBox(agents)).y);
      await expect(sidebar(page).getByRole("region", { name: /^Needs you/ })).toBeVisible();

      // Open shell: touch-only mode shows touch keybar.
      await sidebar(page)
        .getByRole("button", { name: new RegExp(`${TAG}-shell`) })
        .first()
        .click();
      const term = page.locator('[data-focused="true"] [data-terminal]').first();
      await expect(term).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-keyboard-mode="touch"]')).toBeVisible();
      await expect(keysBar(page)).toBeVisible();

      // Real hardware keydown while visualViewport does not shrink auto-hides touch keybar (Persona A).
      await term.locator("textarea").first().focus();
      await page.keyboard.press("KeyA");
      await page.keyboard.press("Backspace");
      await expect(page.locator('[data-keyboard-mode="external"]')).toBeVisible();
      await expect(keysBar(page)).toHaveCount(0);

      // Manual fallback toggle in status bar restores and re-hides the touch keybar cleanly.
      const toggle = page.getByRole("button", { name: "Show key bar", exact: true });
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(keysBar(page)).toBeVisible();
      await page.getByRole("button", { name: "Hide key bar", exact: true }).click();
      await expect(keysBar(page)).toHaveCount(0);

      // Emulate soft keyboard shrinking visualViewport (>= 150 px): restores touch mode and touch keybar.
      await page.evaluate(() => {
        const vv = window.visualViewport;
        if (vv === null) return;
        Object.defineProperty(vv, "height", { configurable: true, value: document.documentElement.clientHeight - 320 });
        vv.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator('[data-keyboard-mode="touch"]')).toBeVisible();
      await expect(keysBar(page)).toBeVisible();
    } finally {
      endAgent("host", shell);
      endAgent("host", waiting);
    }
  });

  test("portrait 820x1180: rail and slide-over sidebar match desktop Spaces above Needs-you hierarchy", async ({
    page,
  }) => {
    const waiting = namedAgent(`${TAG}-port`, "omo", "blocked", "website");
    try {
      await fold(page, { width: 820, height: 1180 });
      await page.goto("/");
      const rail = page.locator("aside[data-rail]");
      await expect(rail).toBeVisible({ timeout: 20_000 });
      const railSpaces = rail.locator('[data-sidebar-pane="spaces"]');
      const railAgents = rail.locator('[data-sidebar-pane="agents"]');
      expect((await laidOutBox(railSpaces)).y).toBeLessThan((await laidOutBox(railAgents)).y);

      await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
      const drawer = page.locator("[data-sidebar-drawer]");
      await expect(drawer).toBeVisible();
      const drawerSpaces = drawer.getByRole("region", { name: "Spaces", exact: true });
      const drawerAgents = drawer.getByRole("region", { name: "Agents" });
      await expect(drawerSpaces).toBeVisible();
      await expect(drawerAgents).toBeVisible();
      expect((await laidOutBox(drawerSpaces)).y).toBeLessThan((await laidOutBox(drawerAgents)).y);
      await expect(drawer.getByRole("region", { name: /^Needs you/ })).toBeVisible();

      // Selecting an agent from the slide-over drawer opens it and closes the drawer.
      await drawer
        .getByRole("button", { name: new RegExp(`${TAG}-port`) })
        .first()
        .click();
      await expect(drawer).toHaveCount(0);
      await expect(page.locator('[data-focused="true"] [data-terminal]').first()).toBeVisible({ timeout: 15_000 });
    } finally {
      endAgent("host", waiting);
    }
  });

  test("Split View 678x1024: mutually exclusive drawers never overlap or squeeze terminal, and status bar never clips", async ({
    page,
  }) => {
    const waiting = namedAgent(`${TAG}-split`, "omo", "blocked", "website");
    try {
      await fold(page, { width: 678, height: 1024 });
      await page.goto("/");
      await expect(page.locator("aside[data-rail]")).toBeVisible({ timeout: 20_000 });
      await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
      await page
        .locator("[data-sidebar-drawer]")
        .getByRole("button", { name: new RegExp(`${TAG}-split`) })
        .first()
        .click();
      const main = page.getByRole("main");
      await expect(page.locator('[data-focused="true"] [data-terminal]').first()).toBeVisible({ timeout: 15_000 });
      const baseMainWidth = (await laidOutBox(main)).width;
      expect(baseMainWidth).toBeGreaterThanOrEqual(580);

      // Opening Inspector in Split View renders an overlay drawer without squeezing the terminal.
      await page.getByRole("button", { name: "Show inspector", exact: true }).click();
      const inspectorDrawer = page.locator("[data-inspector-drawer]");
      await expect(inspectorDrawer).toBeVisible();
      expect((await laidOutBox(main)).width).toBe(baseMainWidth);
      await expect(page.locator("[data-sidebar-drawer]")).toHaveCount(0);

      // Opening the left sidebar drawer automatically closes the right inspector drawer (zero overlap).
      await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
      await expect(page.locator("[data-sidebar-drawer]")).toBeVisible();
      await expect(inspectorDrawer).toHaveCount(0);

      // Escape closes the open drawer cleanly.
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-sidebar-drawer]")).toHaveCount(0);

      // Status bar has zero horizontal overflow and no clipped interactive badges.
      const barCheck = await page.locator("footer").evaluate((footer) => {
        const rect = footer.getBoundingClientRect();
        const badges = [...footer.querySelectorAll("button, [data-terminal-count]")].map((el) => {
          const box = el.getBoundingClientRect();
          return { text: el.textContent?.trim() ?? "", right: box.right, clipped: box.right > rect.right + 1 };
        });
        return { overflowX: footer.scrollWidth > footer.clientWidth + 1, badges };
      });
      expect(barCheck.overflowX).toBe(false);
      expect(barCheck.badges.filter((b) => b.clipped)).toEqual([]);
    } finally {
      endAgent("host", waiting);
    }
  });
});
