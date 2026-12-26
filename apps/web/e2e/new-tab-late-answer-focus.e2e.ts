import type { Page } from "@playwright/test";
import { expect, opened, openNewTerminal, terminalCount, test, pressNewTab } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

test.use({ serviceWorkers: "block" });

/** The answer to terminal.run: the started terminal, address first. */
const RUN_ANSWER = '"result":{"address"';

/** Slows every closing animation, so whatever a spec does next reliably happens inside the close. */
const SLOW_EXITS =
  "[data-ending-style] { transition-duration: 1500ms !important; animation-duration: 1500ms !important; }";

/** Holds every closing animation until endExits: on a loaded runner a spec's next step can outlast any slowed exit. */
const HELD_EXITS = "[data-ending-style] { transition-duration: 600s !important; animation-duration: 600s !important; }";

/** Ends the held closing animations at once; Base UI then hands the keyboard back as it would at their natural end. */
const endExits = (page: Page) =>
  page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      if (target?.closest("[data-ending-style]")) animation.finish();
    }
  });

/** Two frames: Base UI hands the keyboard back as an exit ends, and the focus it gives lands by then. */
const twoFrames = (page: Page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))),
  );

/**
 * Moves the second of two tabs left through its menu, with exits slowed or held; returns that menu while it closes. Its
 * closing popup, found by its text: another menu may close beside it, and the accessibility tree can drop a closing
 * popup's item before the popup is gone.
 */
async function moveTabLeftAndKeepClosing(page: Page, exits = SLOW_EXITS) {
  await page.goto("/");
  await openNewTerminal(page);
  await openNewTerminal(page);
  await page.addStyleTag({ content: exits });
  await page.getByRole("tablist", { name: "Tabs" }).getByRole("tab").nth(1).click({ button: "right" });
  // Entry and exit share the same starting opacity and scale. Closing before entry has moved can leave no exit
  // transition to hold, even though the menu item already accepts clicks (#3817).
  const menu = page.locator('[role="menu"]').filter({ hasText: "Move tab left" });
  await opened(menu);
  await menu.getByRole("menuitem", { name: "Move tab left" }).click();
  const closing = menu.and(page.locator("[data-ending-style]"));
  await expect(closing, "Move tab left must start closing before focus moves").toHaveCount(1);
  const running = await closing.evaluateAll((menus) =>
    menus.some((popup) => popup.getAnimations().some((motion) => motion.playState === "running")),
  );
  expect(running, "The tab menu must have an exit transition to hold").toBe(true);
  return closing;
}

// A run's answer can reach the page after the person has moved on: the terminal is listed and shown, then a menu is
// opened, then the answer lands (#360). Placing the terminal and handing it the held keys must not take the keyboard
// from what the person opened since.
test("a run that answers after a menu was opened leaves the keyboard in the menu", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const answers = (): number => link.received().filter((frame) => frame.includes(RUN_ANSWER)).length;
  const answersBefore = answers();
  const releaseAnswer = link.holdFromHost(RUN_ANSWER);
  const count = await terminalCount(page);
  await pressNewTab(page.getByRole("button", { name: "New tab" }).first());
  // The core started it and the feed lists it; the page has not heard the run's answer.
  await count.grown();
  expect(answers()).toBe(answersBefore);
  // Choosing Terminal starts closing New tab's menu, and the feed can list the terminal before that close ends. A menu
  // opened inside the close is #1014's case (the next test); this one opens once New tab's menu is gone (#1349).
  await expect(page.getByRole("menuitem", { name: /^Terminal/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Session actions" }).click();
  const rename = page.getByRole("menuitem", { name: "Rename…" });
  await expect(rename).toBeVisible();
  const writes = (): number => link.sent().filter((frame) => frame.includes('"method":"doc.set"')).length;
  const writesBefore = writes();

  releaseAnswer();
  // The answer places the terminal (a layout write) and hands it the held keys; its view mounts in its tab and starts.
  await expect.poll(writes, { timeout: 15_000 }).toBeGreaterThan(writesBefore);
  const address = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[data-terminal]")].map((el) => el.getAttribute("data-terminal") ?? "");
    // hc numbers terminals t1 ... t19, t1b, t1c ... (digits, then letters in order): a longer id is newer, and ids of
    // one length order as text. Number("1b") is NaN, so a numeric sort picks any of them once a core passes t19.
    return ids.toSorted((a, b) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0))[0] ?? "";
  });
  await expect(page.locator(`[data-terminal="${address}"][data-ready="true"]`).first()).toContainText("$", {
    timeout: 15_000,
  });
  await expect(page.locator("[data-type-ahead]")).toHaveAttribute("inert", "");

  await expect(rename).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest("[data-terminal]") === null)).toBe(true);
});

// New tab's menu hands the keyboard back once its closing animation ends; a menu opened before then owns it, and the
// closing one must not take it back (#1014). The animation is slowed so the second menu reliably opens inside it.
test("a menu opened while New tab's menu is still closing keeps the keyboard once that menu is gone (#1014)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await page.addStyleTag({ content: SLOW_EXITS });
  // The run's answer is held, so the keyboard stays in the box that holds what is typed for the new terminal.
  const releaseAnswer = link.holdFromHost(RUN_ANSWER);
  await pressNewTab(page.getByRole("button", { name: "New tab" }).first());
  const closing = page.getByRole("menuitem", { name: /^Terminal/ });
  await page.getByRole("button", { name: "Session actions" }).click();
  const rename = page.getByRole("menuitem", { name: "Rename…" });
  await expect(rename).toBeVisible();
  await expect(closing).toHaveCount(0, { timeout: 5_000 });
  await expect(rename).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest('[role="menu"]')?.textContent ?? "")).toContain(
    "Rename…",
  );
  releaseAnswer();
});

// The mirror of #1014: New tab's menu opened while a tab's menu is still closing. The tab's menu hands the keyboard back
// to its tab once its closing animation ends; New tab's menu owns it by then, and losing it closes that menu (it is not
// modal), so the Terminal it offers was never there to choose. The animation is slowed so New tab's menu reliably opens
// inside the close.
test("New tab's menu opened while a tab's menu is still closing stays open once that menu is gone", async ({
  page,
}) => {
  const closing = await moveTabLeftAndKeepClosing(page);
  const newTab = page.getByRole("button", { name: "New tab", exact: true });
  await newTab.click();
  const terminal = page.getByRole("menuitem", { name: /^Terminal/ });
  await expect(terminal).toBeVisible();
  await expect(closing).toHaveCount(0, { timeout: 5_000 });
  await expect(newTab).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => document.activeElement?.closest('[role="menu"]')?.textContent ?? "")).toMatch(
    /Terminal/,
  );
});

// The keyboard can also sit on New tab's trigger while a tab's menu closes: focused there, or with New tab's menu just
// opened and the keyboard not yet moved into it. Neither is inside another menu, and the tab's menu must still leave it
// there, as a session menu does (#2521, #3805): taking it back to the tab closes New tab's menu, which is not modal.
test("a tab's menu still closing leaves the keyboard on New tab once that menu is gone (#3805)", async ({ page }) => {
  const closing = await moveTabLeftAndKeepClosing(page, HELD_EXITS);
  const newTab = page.getByRole("button", { name: "New tab", exact: true });
  await newTab.focus();
  await expect(closing, "The held tab menu must still be closing when New tab has focus").toHaveCount(1);
  await endExits(page);
  await expect(closing).toHaveCount(0, { timeout: 5_000 });
  await twoFrames(page);
  await expect(newTab).toBeFocused();
});

test("New tab's menu open with the keyboard on its trigger stays open once a tab's menu is gone (#3805)", async ({
  page,
}) => {
  const closing = await moveTabLeftAndKeepClosing(page, HELD_EXITS);
  const newTab = page.getByRole("button", { name: "New tab", exact: true });
  await newTab.click();
  const terminal = page.getByRole("menuitem", { name: /^Terminal/ });
  await expect(terminal).toBeVisible();
  await newTab.focus();
  await expect(newTab).toHaveAttribute("aria-expanded", "true");
  await expect(closing, "The held tab menu must still be closing with New tab open").toHaveCount(1);
  await endExits(page);
  await expect(closing).toHaveCount(0, { timeout: 5_000 });
  await twoFrames(page);
  await expect(newTab).toHaveAttribute("aria-expanded", "true");
  await expect(terminal).toBeVisible();
});

test("Escape returns focus to New tab after a press on a disabled item", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "New tab", exact: true });
  await trigger.press("Enter");
  await opened(page.getByRole("menu"));
  const file = page.getByRole("menuitem", { name: "File", exact: true });
  await expect(file).toHaveAttribute("aria-disabled", "true");
  // Playwright normally refuses clicks on aria-disabled rows. A pointer can still reach one.
  await file.click({ force: true });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Escape from a focused New tab row restores the trigger after the held exit", async ({ page }) => {
  await page.goto("/");
  await page.addStyleTag({ content: HELD_EXITS });
  const trigger = page.getByRole("button", { name: "New tab", exact: true });
  await trigger.press("Enter");
  const menu = page.getByRole("menu");
  await opened(menu);
  await page.keyboard.press("ArrowDown");
  await expect(menu.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const closing = page.locator('[role="menu"][data-ending-style]');
  await expect(closing).toHaveCount(1);
  await endExits(page);
  await expect(closing).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
