import type { Page } from "@playwright/test";
import { WAITING_ANNOUNCEMENT } from "../src/approval/waiting-keys.ts";
import { agentRow, endAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { expectTouchTargets, fakeSoftKeyboard, key, keysBar, PHONE } from "./phone-key-bar.ts";

// An agent waiting on a person with nothing this client can draw a card for gets Esc and the arrows over its
// terminal, one tap each, and answers in the terminal itself; the strip goes once the agent stops waiting (#1527, #5532).
test.use({ serviceWorkers: "block" });

/** An OSC 7501 status report, as an agent writes it. */
const osc = (fields: string) => `printf '\\033]7501;${fields}\\033\\\\'`;

/** Asks "Continue?" as a blocked agent, then prints the line it read (cat -v) as working. */
function startWaiting(name: string, app: string, generic = false): string {
  const script = [
    osc(generic ? `state=blocked:app=${app}` : `state=blocked:kind=permission:app=${app}`),
    ...(generic ? ["seq 1 100"] : []),
    "printf 'Continue? [Y/n] '",
    "IFS= read -r line",
    osc(`state=working:app=${app}`),
    `printf 'got:%s\\n' "$line" | cat -v`,
    "exec sleep 600",
  ].join("; ");
  const started: unknown = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  return String(started.address);
}

const strip = (page: Page) => page.getByRole("group", { name: "Answer the waiting agent" });

/** Enter, in the terminal itself: the strip has no key that accepts. */
async function enterInTerminal(page: Page, address: string): Promise<void> {
  await expect(strip(page).getByRole("button", { name: "Enter" })).toHaveCount(0);
  await page.locator(`[data-terminal="${address}"] textarea`).focus();
  await page.keyboard.press("Enter");
}

test("desktop: generic blocked output leaves the whole grid visible and accepts hardware input", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const address = startWaiting("blocked-output", "demo-agent", true);
  try {
    await page.goto("/");
    await agentRow(page, "blocked-output", false).click({ timeout: 20_000 });
    const output = page.locator(`[data-terminal="${address}"]`);
    await expect(output).toContainText("Continue?", { timeout: 15_000 });
    await expect(page.locator(`[data-approval-live="${address}"]`)).toHaveText(WAITING_ANNOUNCEMENT);
    await expect(strip(page)).toHaveCount(0);
    await expect(page.locator("[data-held-grid]")).toHaveCount(0);
    expect(await output.evaluate((element) => element.style.marginTop)).toBe("");
    await output.locator("textarea").focus();
    await page.keyboard.type("yes");
    await page.keyboard.press("Enter");
    await expect(output).toContainText("got:yes");
  } finally {
    endAgent("host", address);
  }
});

test("desktop: Esc, an arrow and Enter reach the waiting agent, and the strip goes once it moves on", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const address = startWaiting("asker-desk", "demo-agent");
  try {
    await page.goto("/");
    await agentRow(page, "asker-desk", false).click({ timeout: 20_000 });
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
    // Its appearance is announced through the pane's polite region (#1555).
    await expect(page.locator(`[data-approval-live="${address}"]`)).toHaveText(WAITING_ANNOUNCEMENT);
    await strip(page).getByRole("button", { name: "Escape" }).click();
    await strip(page).getByRole("button", { name: "Arrow up" }).click();
    await enterInTerminal(page, address);
    await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("got:^[^[[A", { timeout: 10_000 });
    await expect(strip(page)).toHaveCount(0, { timeout: 10_000 });
  } finally {
    endAgent("host", address);
  }
});

test("a Claude Code agent whose screen draws no card gets the strip (#1555)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const address = startWaiting("asker-card", "claude-code");
  try {
    await page.goto("/");
    await agentRow(page, "asker-card", false).click({ timeout: 20_000 });
    await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("Continue?", { timeout: 15_000 });
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(`[data-approval="${address}"]`)).toHaveCount(0);
    await enterInTerminal(page, address);
    await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("got:", { timeout: 10_000 });
    await expect(strip(page)).toHaveCount(0, { timeout: 10_000 });
  } finally {
    endAgent("host", address);
  }
});

test.describe("phone", () => {
  test.use(PHONE);

  test("one tap presses a key, with the keyboard down and 44 pt keys", async ({ page }) => {
    const address = startWaiting("asker-phone", "demo-agent", true);
    try {
      await page.goto("/");
      await agentRow(page, "asker-phone", false).click({ timeout: 20_000 });
      await expect(strip(page)).toBeVisible({ timeout: 15_000 });
      await expectTouchTargets(strip(page));
      await strip(page).getByRole("button", { name: "Escape" }).tap();
      await expect(page.locator("[data-terminal] textarea")).not.toBeFocused();
      await enterInTerminal(page, address);
      await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("got:^[", { timeout: 10_000 });
      await expect(strip(page)).toHaveCount(0, { timeout: 10_000 });
    } finally {
      endAgent("host", address);
    }
  });

  test("the strip sits under the output and over the key bar, covering no terminal line (Notion mockup P4)", async ({
    page,
  }) => {
    const address = startWaiting("asker-below", "demo-agent");
    try {
      await page.goto("/");
      await agentRow(page, "asker-below", false).click({ timeout: 20_000 });
      await expect(strip(page)).toBeVisible({ timeout: 15_000 });
      const card = await strip(page).boundingBox();
      const output = await page.locator(`[data-terminal="${address}"]`).locator("..").boundingBox();
      const bar = await keysBar(page).boundingBox();
      if (card === null || output === null || bar === null) throw new Error("strip, output or key bar not laid out");
      expect(card.y).toBeGreaterThanOrEqual(output.y + output.height - 1);
      expect(card.y + card.height).toBeLessThanOrEqual(bar.y + 1);
    } finally {
      endAgent("host", address);
    }
  });

  test("a tap with the keyboard up keeps the keyboard up and the terminal focused (#1549 review)", async ({ page }) => {
    const address = startWaiting("asker-up", "demo-agent");
    try {
      await fakeSoftKeyboard(page);
      await page.goto("/");
      await agentRow(page, "asker-up", false).click({ timeout: 20_000 });
      await expect(strip(page)).toBeVisible({ timeout: 15_000 });
      await key(page, "Show keyboard").click();
      const input = page.locator("[data-terminal] textarea");
      await expect(keysBar(page)).toBeVisible();
      await expect(input).toBeFocused();
      await strip(page).getByRole("button", { name: "Escape" }).tap();
      await enterInTerminal(page, address);
      await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("got:^[", { timeout: 10_000 });
      await expect(input).toBeFocused();
      await expect(keysBar(page)).toBeVisible();
      await expect(key(page, "Hide keyboard")).toBeVisible();
    } finally {
      endAgent("host", address);
    }
  });
});
