import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { seedSpaces } from "./layout-doc.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { fakeSoftKeyboard, key, keysBar, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";

// The keys under a touch phone's terminal with its keyboard down (#1546, #2499), as the review of #1546 asked (#1555).
test.use({ serviceWorkers: "block", ...PHONE });

test("the keys panel sits on the screen's bottom, the terminal right above it and no tabs bar under it (#2499, #2879)", async ({
  page,
}) => {
  await fakeSoftKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
  const keys = keysBar(page);
  await expect(keys).toBeVisible();
  await expect(page.getByLabel("Tabs in this space")).toHaveCount(0);
  const [screen, panel] = await Promise.all([page.locator("[data-terminal]").boundingBox(), keys.boundingBox()]);
  if (screen === null || panel === null) throw new Error("a box is missing");
  expect(Math.abs(screen.y + screen.height - panel.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(panel.y + panel.height - 844)).toBeLessThanOrEqual(1);
});

test("in no tab, the jump button sits at the terminal's corner: nothing round floats over the terminal (#1555)", async ({
  page,
}) => {
  const name = "row-fit-jump";
  await fakeSoftKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  // A shell started after the page loaded is in no tab, and an empty layout keeps it out of one.
  const shell = startIdleShell("host", name);
  try {
    await agentRow(page, name, false).click({ timeout: 20_000 });
    const keys = keysBar(page);
    await expect(keys).toBeVisible({ timeout: 15_000 });
    seedSpaces([]);
    await expect(page.locator("[data-phone-tabs]")).toHaveCount(0, { timeout: 10_000 });
    const terminal = page.locator("[data-terminal]");
    hcOn("host", ["send", "--force", shell, "seq 1 200"]);
    // The typed command already holds "200": wait for the output's last line on a row of its own, so the scroll below
    // happens once the 200 lines are there and the view has something to scroll back through (#2477).
    await expect(terminal.locator(".term-row").filter({ hasText: /^\s*200\s*$/ })).toHaveCount(1, { timeout: 15_000 });
    const viewport = page.locator("[data-slot=terminal-viewport]");
    // A following view goes back to its end after a scroll a script makes (#3618): the reader leaves it first.
    await leaveEndAsReader(viewport);
    await viewport.evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    const jump = page.getByRole("button", { name: /^Jump to bottom/ });
    await expect(jump).toBeVisible({ timeout: 10_000 });
    const [button, screen, row] = await Promise.all([jump.boundingBox(), terminal.boundingBox(), keys.boundingBox()]);
    if (button === null || screen === null || row === null) throw new Error("a box is missing");
    // No round button floats with the keys docked (#2879), so nothing over the terminal needs clearing.
    expect(screen.y + screen.height).toBeLessThanOrEqual(row.y + 1);
    expect(screen.y + screen.height - (button.y + button.height)).toBeLessThan(32);
  } finally {
    endAgent("host", shell);
  }
});

test("the idle Type field fits its own line, so no scroll strip draws inside it (#2670)", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const field = page.getByRole("group", { name: "Input card", exact: true }).getByLabel("Type into the terminal");
  await expect(field).toBeFocused();
  // Idle: the card stays open while the terminal takes the focus, and the field is back to its 44 pt pill.
  await terminal.click();
  await expect.poll(async () => (await field.boundingBox())?.height).toBe(44);
  // A field that cannot scroll draws nothing inside itself: on Android's WebView a scrollable textarea renders a grey
  // bar down its right edge, the unlabeled object this item is about.
  expect(await field.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
});
