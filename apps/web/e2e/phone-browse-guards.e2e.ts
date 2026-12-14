import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { reportedRows, reportRowOf, startMouseTracking, stopMouseTracking } from "./mouse-tracking.ts";
import { openPhoneTerminal, PHONE, readOnlyButton, settledGrid, startBrowsing } from "./phone-key-bar.ts";
import { pointOnRowStart } from "./terminal-points.ts";
import { closeSettings, openTerminalSettings } from "./terminal-settings.ts";
import { Touch } from "./touch.ts";

// Pin the ratio to one so Chromium's emulated wheel input and the scroll offset use the same pixels.
test.use({ serviceWorkers: "block", ...PHONE, deviceScaleFactor: 1 });

const browse = readOnlyButton;
const input = (page: Page) => page.locator("[data-terminal] textarea");

const touchAction = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).touchAction);

test("the terminal pans vertically only: its pinch is its own (#2787)", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  expect(await touchAction(terminal.locator("xpath=ancestor-or-self::*[contains(@class,'wterm')][1]"))).toBe("pan-y");
});

test("the rest of the page keeps the base's manipulation beside the terminal's pan-y", async ({ page }) => {
  await openPhoneTerminal(page);
  const base = await touchAction(page.getByRole("banner"));
  test.skip(
    base === "auto",
    "pending #1382: the base's * { touch-action: manipulation } is not on this branch's base yet",
  );
  expect(base).toBe("manipulation");
});

test("browsing read-only, the configured wheel distance applies without reporting to the program", async ({ page }) => {
  await page.goto("/");
  await openTerminalSettings(page);
  const sensitivity = page.getByRole("textbox", { name: "Scroll sensitivity", exact: true });
  await sensitivity.fill("2");
  await sensitivity.press("Enter");
  await expect(sensitivity).toHaveValue("2");
  await closeSettings(page);

  const terminal = await openPhoneTerminal(page);
  await page.keyboard.type("seq 1 200\r");
  await expect(terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: /^200\s*$/ })).toHaveCount(1);
  await startMouseTracking(page, terminal);
  await input(page).blur();
  await startBrowsing(page);
  await settledGrid(page, terminal);

  const at = await pointOnRowStart(terminal, "delta epsilon zeta");
  await page.mouse.move(at.x, at.y);
  const top = () => terminal.evaluate((element) => element.scrollTop);
  const bottom = await terminal.evaluate((element) => element.scrollHeight - element.clientHeight);
  await expect.poll(top).toBe(bottom);
  await page.mouse.wheel(0, -120);
  await expect.poll(top).toBe(bottom - 240);
  await page.mouse.wheel(0, 120);
  await expect.poll(top).toBe(bottom);

  await browse(page).click();
  await expect(browse(page)).toHaveCount(0);
  // A tap after browsing is reported; anything the wheel sent would have been echoed before it. It is aimed once the
  // grid fits again: leaving browse mode brings the keys panel back under the terminal (#2499).
  await settledGrid(page, terminal);
  const touch = await Touch.on(page);
  const before = (await reportedRows(terminal)).length;
  await touch.tap(await pointOnRowStart(terminal, "alpha beta gamma"));
  await expect.poll(() => reportedRows(terminal).then((rows) => rows.length)).toBeGreaterThan(before);
  expect(await reportedRows(terminal)).not.toContain(await reportRowOf(terminal, "delta epsilon zeta"));
  expect(await terminal.textContent()).not.toMatch(/\^\[\[<6[45];\d+;\d+M/);
  await stopMouseTracking(page);
});

test("browsing read-only ends when another terminal is opened", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await input(page).blur();
  await startBrowsing(page);
  await expect(terminal).toHaveAttribute("data-browsing", "true");

  await page.getByRole("button", { name: "Back to agents" }).click();
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  const next = page.locator("[data-terminal]");
  await expect(next).toContainText("$", { timeout: 15_000 });
  await expect(next).not.toHaveAttribute("data-browsing", "true");
  await input(page).blur();
  await expect(browse(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Read-only" })).toHaveCount(0);
});
