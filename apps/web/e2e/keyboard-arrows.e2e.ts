import { startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { rows } from "./sidebar-measure.ts";

test.use({ serviceWorkers: "block" });

endOwnTerminals();

test("the arrow keys, Home and End stay inside the focused list", async ({ page }) => {
  // Two idle agents, listed under Idle: a New tab shell is no Agents row (#3408).
  startIdleShell("host", "arrows-one");
  startIdleShell("host", "arrows-two");
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  const spaces = rows(sidebar.getByRole("region", { name: "Spaces" }));
  const idle = rows(sidebar.getByRole("region", { name: "Idle" }));
  await expect(idle.nth(1)).toBeVisible({ timeout: 15_000 });
  await spaces.last().focus();
  await page.keyboard.press("ArrowDown");
  await expect(spaces.last()).toBeFocused();
  await idle.first().focus();
  await page.keyboard.press("ArrowUp");
  await expect(idle.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(idle.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(idle.first()).toBeFocused();
  const machines = sidebar.getByRole("region", { name: "Spaces" });
  const studio = machines.locator("[data-machine-header]").first();
  await studio.focus();
  await page.keyboard.press("ArrowRight");
  await expect(machines.getByRole("button", { name: /^New space on / }).first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(studio).toBeFocused();
});
