import type { Page } from "@playwright/test";
import { agentRow, endAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { hcOn } from "./machine-switch.ts";
import { PHONE } from "./phone-key-bar.ts";

// A waiting agent's card offers keys only while they can reach the terminal: not while its view is still opening, and
// not while the link is down and being carried on over a new socket, when the agent's last status may be stale.
test.use({ serviceWorkers: "block", ...PHONE });

const osc = (fields: string) => `printf '\\033]7501;${fields}\\033\\\\'`;

function startWaiting(name: string): string {
  const script = [
    osc("state=blocked:kind=permission:app=demo-agent"),
    "printf 'Continue? [Y/n] '",
    "exec sleep 600",
  ].join("; ");
  const started: unknown = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  return String(started.address);
}

const strip = (page: Page) => page.getByRole("group", { name: "Answer the waiting agent" });

test("no card while the terminal is still opening; it shows once the screen is in", async ({ page }) => {
  const socket = await routeHcSocket(page);
  const address = startWaiting("asker-opening");
  try {
    await page.goto("/");
    const row = agentRow(page, "asker-opening", false);
    await expect(row).toBeVisible({ timeout: 20_000 });
    const release = socket.hold("terminal.attach");
    await row.click();
    await expect(page.getByRole("status").filter({ hasText: "Opening" }).first()).toBeVisible({ timeout: 15_000 });
    await expect(strip(page)).toHaveCount(0);
    release();
    await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("Continue?", { timeout: 15_000 });
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
  } finally {
    endAgent("host", address);
  }
});

test("a dropped link takes the card down while it reconnects, and the card is back once the session is", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  const address = startWaiting("asker-drop");
  try {
    await page.goto("/");
    await agentRow(page, "asker-drop", false).click({ timeout: 20_000 });
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
    await socket.drop(true);
    await expect.poll(socket.refused).toBeGreaterThan(0);
    await expect(strip(page)).toHaveCount(0);
    const opened = socket.opened();
    socket.restore();
    await expect.poll(socket.opened, { timeout: 15_000 }).toBeGreaterThan(opened);
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
  } finally {
    endAgent("host", address);
  }
});
