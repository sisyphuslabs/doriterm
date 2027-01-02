// A split's terminal starts asynchronously. The person can pick another tab before it answers, and that pick is theirs:
// the split still lands in the tab it was asked for, but it must not select that tab again (#1539). A tab saved while
// the split's terminal starts is no such pick: the person is still on it, and the new pane takes the focus (#2891).
// A split whose pane closed meanwhile opens its terminal in a new tab, and that tab too leaves the pick in view (#1763).
// A pane the person went to is a pick as well: a new tab that starts late would hide it and take their keys along.
import type { Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { expect, openNewTerminal, pressNewTab, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { focusChord, pagePlatform, pressShortcut } from "./platform-keys.ts";
import { selectedIndex, tabNumberChord, tabs } from "./tab-strip.ts";

endOwnTerminals();

test.use({ serviceWorkers: "block" });

/** How many terminal.run requests the page has sent. */
const runs = (frames: readonly string[]): number =>
  frames.filter((frame) => frame.includes('"method":"terminal.run"')).length;

test("a split that starts after the person picked another tab leaves that tab selected", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await openNewTerminal(page);
  await openNewTerminal(page);
  expect(await tabs(page).count()).toBeGreaterThanOrEqual(3);

  const splitAt = await selectedIndex(page);
  const picked = splitAt === 0 ? 1 : 0;
  const before = runs(link.sent());
  // The split's terminal start is held, so the split cannot land until the person has picked another tab.
  const release = link.hold("terminal.run");
  await page.getByRole("button", { name: "Split right" }).click();
  await expect.poll(() => runs(link.sent()), { timeout: 15_000 }).toBe(before + 1);
  await page.keyboard.press(await tabNumberChord(page, picked + 1));
  await expect(tabs(page).nth(picked)).toHaveAttribute("aria-selected", "true");
  const pickedControls = (await tabs(page).nth(picked).getAttribute("aria-controls")) ?? "";
  const pickedTerminal = page.locator(`[id="${pickedControls}"] [data-terminal]`).first();
  await expect(pickedTerminal.getByRole("textbox")).toBeFocused();

  release();
  const controls = (await tabs(page).nth(splitAt).getAttribute("aria-controls")) ?? "";
  // The split's pane lands in its own tab while the pick stays selected.
  await expect(page.locator(`[id="${controls}"] [data-terminal]`)).toHaveCount(2, { timeout: 15_000 });
  await expect(tabs(page).nth(picked)).toHaveAttribute("aria-selected", "true");
  await expect(tabs(page).nth(splitAt)).toHaveAttribute("aria-selected", "false");
  // The terminal in view keeps the keyboard as well (#1704's claim does not reach a tab out of view).
  await expect(pickedTerminal.getByRole("textbox")).toBeFocused();
});

for (const went of ["the other pane", "the pane that had the focus"] as const) {
  test(`a new tab that starts while the person types in ${went} opens behind it, and every key stays there`, async ({
    page,
  }) => {
    const link = await routeHcSocket(page);
    await page.goto("/");
    const first = await (await openNewTerminal(page)).getAttribute("data-terminal");
    await page.getByRole("button", { name: "Split right" }).first().click();
    const second = page.locator('[data-focused="true"] [data-terminal]');
    await expect(second).not.toHaveAttribute("data-terminal", first ?? "", { timeout: 15_000 });
    await expect(second).toContainText("$", { timeout: 15_000 });
    const address = went === "the other pane" ? first : await second.getAttribute("data-terminal");
    const count = await tabs(page).count();
    const at = await selectedIndex(page);

    const before = runs(link.sent());
    const release = link.hold("terminal.run");
    await pressNewTab(page.getByRole("button", { name: "New tab", exact: true }).first());
    await expect.poll(() => runs(link.sent()), { timeout: 15_000 }).toBe(before + 1);
    // Typed before the person goes elsewhere: this is the new terminal's.
    await page.keyboard.type("new");
    const there = page.locator(`[data-terminal="${address}"]`);
    await there.click();
    await page.keyboard.type("he");

    release();
    await expect(tabs(page)).toHaveCount(count + 1, { timeout: 15_000 });
    await page.keyboard.type("re");
    await expect(there).toContainText("$ here");
    await expect(there.getByRole("textbox")).toBeFocused();
    await expect(tabs(page).nth(at)).toHaveAttribute("aria-selected", "true");

    await tabs(page).nth(count).click();
    await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toContainText("$ new");
  });
}

/**
 * Presses Split right with its terminal start held, closes the pane it splits, picks another tab and lets the start go:
 * the terminal opens in a new tab (`tabsAfter` of them) behind the pick, which stays selected and keeps the keyboard.
 */
async function splitOfClosedPane(page: Page, link: Awaited<ReturnType<typeof routeHcSocket>>, tabsAfter: number) {
  const before = runs(link.sent());
  const release = link.hold("terminal.run");
  // The top bar's Split right, which splits the focused pane; a tab of two panes has one in each pane's header as well.
  await page.getByRole("button", { name: "Split right" }).first().click();
  await expect.poll(() => runs(link.sent()), { timeout: 15_000 }).toBe(before + 1);
  const source = page.locator('[data-focused="true"] [data-terminal]');
  const address = (await source.getAttribute("data-terminal")) ?? "";
  await source.getByRole("textbox").focus();
  await pressShortcut(page, "pane.close");
  await expect(page.locator(`[data-terminal="${address}"]`)).toHaveCount(0);

  const picked = (await selectedIndex(page)) === 0 ? 1 : 0;
  await page.keyboard.press(await tabNumberChord(page, picked + 1));
  await expect(tabs(page).nth(picked)).toHaveAttribute("aria-selected", "true");
  const pickedControls = (await tabs(page).nth(picked).getAttribute("aria-controls")) ?? "";
  const pickedTerminal = page.locator(`[id="${pickedControls}"] [data-terminal]`).first();
  await expect(pickedTerminal.getByRole("textbox")).toBeFocused();

  release();
  await expect(tabs(page)).toHaveCount(tabsAfter, { timeout: 15_000 });
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText(/The pane you split had closed/),
  ).toBeVisible();
  await expect(tabs(page).nth(picked)).toHaveAttribute("aria-selected", "true");
  await expect(pickedTerminal.getByRole("textbox")).toBeFocused();
}

test("a split whose tab closed with its pane while it started opens its new tab behind the tab picked meanwhile", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await openNewTerminal(page);
  await openNewTerminal(page);
  const count = await tabs(page).count();
  expect(count).toBeGreaterThanOrEqual(3);
  // The selected tab has the one pane, so closing it closes the tab: the split no longer has a tab to land in.
  await splitOfClosedPane(page, link, count);
});

test("a split whose pane closed while it started opens a new tab behind the tab picked meanwhile", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await openNewTerminal(page);
  const count = await tabs(page).count();
  // A tab of two panes: closing the one the split comes off keeps the tab, but the split finds its pane gone.
  await page.getByRole("button", { name: "Split right" }).click();
  await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toHaveCount(2, { timeout: 15_000 });
  await splitOfClosedPane(page, link, count + 1);
});

test("a split from a tab saved while its terminal starts focuses the new pane, as the person is still on that tab", async ({
  page,
}) => {
  // With no layout saved, a live terminal shows in a tab of no document until its adoption is saved. The save is held
  // past the split's press and let go before the split's terminal answers, as a loaded core orders them.
  clearLayout();
  const first = startShell("host", "split-saved-meanwhile");
  try {
    const link = await routeHcSocket(page);
    const saves = link.hold("doc.set");
    await page.goto("/");
    await expect(page.locator("#tab-panel-transient")).toBeVisible({ timeout: 20_000 });
    const terminal = page.locator(`[data-terminal="${first}"]`);
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    await terminal.getByRole("textbox").focus();
    const started = Promise.withResolvers<void>();
    const starts = link.holdFromHost((frame) => {
      if (!frame.includes('"result":{"address"')) return false;
      started.resolve();
      return true;
    });
    await Promise.all([started.promise, page.getByRole("button", { name: "Split right" }).first().click()]);
    saves();
    await expect(page.locator('[role="tabpanel"]:not(#tab-panel-transient)')).toHaveCount(1, { timeout: 15_000 });
    // The adopted tab shows the split before its write is acknowledged. The keyboard and pane actions must agree now.
    const saveSplit = link.hold("doc.set");
    try {
      starts();
      const second = page.locator(`[data-terminal]:not([data-terminal="${first}"])`);
      await expect(second.getByRole("textbox")).toBeFocused();
      const selected = page.locator('[data-focused="true"] [data-terminal]');
      await expect(selected).toHaveAttribute("data-terminal", (await second.getAttribute("data-terminal")) ?? "");
      const field = terminal.getByRole("textbox");
      const moved = await field.evaluateHandle((input) => ({
        next: new Promise<void>((resolve) => input.addEventListener("focus", () => resolve(), { once: true })),
      }));
      await page.keyboard.press(focusChord(await pagePlatform(page), "left"));
      await moved.evaluate((event) => event.next);
      await expect(selected).toHaveAttribute("data-terminal", first);
    } finally {
      saveSplit();
    }
  } finally {
    hcOn("host", ["kill", first]);
  }
});

const answersStart = (frame: string): boolean => frame.includes('"result":{"address"');

for (const later of ["a split", "a second new tab"] as const)
  test(`a new tab whose start is answered right behind the one of ${later} asked for after it opens behind that one`, async ({
    page,
  }) => {
    clearLayout();
    const link = await routeHcSocket(page);
    await page.goto("/");
    let first = "";
    const firstAnswer = link.holdFromHost((frame) => {
      if (answersStart(frame)) first ||= frame;
      return frame === first;
    });
    await pressNewTab(
      page
        .getByRole("button", { name: "New tab" })
        .or(page.getByRole("button", { name: "New terminal" }))
        .first(),
    );
    // Listed by the feed before its start is answered.
    const earlier = page.locator("#tab-panel-transient [data-terminal]");
    await expect(earlier).toContainText("$", { timeout: 15_000 });
    const earlierAddress = (await earlier.getAttribute("data-terminal")) ?? "";
    const answered = Promise.withResolvers<void>();
    const laterAnswer = link.holdFromHost((frame) => {
      if (!answersStart(frame) || frame === first) return false;
      answered.resolve();
      return true;
    });
    if (later === "a split") await page.getByRole("button", { name: "Split right" }).first().click();
    else await pressNewTab(page.getByRole("button", { name: "New tab" }).first());
    await answered.promise;

    // Both in one turn of the page, before the later terminal's view is there to take the keyboard.
    laterAnswer();
    firstAnswer();
    const selected = page.locator('[role="tabpanel"]:not([hidden]) [data-focused="true"] [data-terminal]');
    await expect(page.locator('[role="tabpanel"]:not(#tab-panel-transient) [data-terminal]')).toHaveCount(2, {
      timeout: 15_000,
    });
    await expect(selected.getByRole("textbox")).toBeFocused();
    await expect(selected).not.toHaveAttribute("data-terminal", earlierAddress);
  });

test("a split that starts while the person types in the sidebar filter leaves the keyboard there", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const before = runs(link.sent());
  const release = link.hold("terminal.run");
  await page.getByRole("button", { name: "Split right" }).first().click();
  await expect.poll(() => runs(link.sent()), { timeout: 15_000 }).toBe(before + 1);
  await page.getByRole("button", { name: "Filter sidebar" }).click();
  await page.keyboard.type("ho");
  const filter = page.locator("input:focus");
  await expect(filter).toHaveValue("ho");

  release();
  const shown = page.locator('[role="tabpanel"]:not([hidden]) [data-terminal][data-ready="true"]');
  await expect(shown).toHaveCount(2, { timeout: 15_000 });
  await expect(shown.nth(1)).toContainText("$", { timeout: 15_000 });
  await page.keyboard.type("me");
  await expect(filter).toHaveValue("home");
});
