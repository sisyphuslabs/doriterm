// A right-click in a terminal opens the terminal's own menu, as every terminal app does (#3445): Copy, Paste, Select
// all, Find, Clear screen and the pane's actions. A program that tracks the mouse gets the press instead; Shift opens
// the menu anyway.
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { startMouseTracking, stopMouseTracking } from "./mouse-tracking.ts";
import { endOwnTerminals } from "./own-terminals.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

const menu = (page: Page) => page.getByRole("menu", { name: "Terminal" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let text = "echo pasted-$((40+2))";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  });
});

test("a right-click opens the terminal's menu; Copy waits for a selection, and Escape gives the keyboard back", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.click({ button: "right", position: { x: 40, y: 40 } });
  // Each row's text is its label followed by its shortcut's key chips.
  const labels = [
    "Copy",
    "Paste",
    "Select all",
    "Find…",
    "Clear screen",
    "Split right",
    "Split down",
    "New tab",
    "Close pane",
  ];
  await expect(menu(page).getByRole("menuitem")).toHaveText(labels.map((label) => new RegExp(`^${label}`)));
  await expect(menu(page).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(terminal.getByRole("textbox")).toBeFocused();
});

test("Paste types the clipboard into the terminal, and a click outside closes the menu", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.click({ button: "right", position: { x: 40, y: 40 } });
  await menu(page).getByRole("menuitem", { name: "Paste" }).click();
  await expect(menu(page)).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("pasted-42", { timeout: 15_000 });
  await terminal.click({ button: "right", position: { x: 40, y: 40 } });
  await expect(menu(page)).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(menu(page)).toBeHidden();
});

test("a right-click at the window's corner keeps the whole menu on screen", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal has no box");
  await page.mouse.click(box.x + box.width - 4, box.y + box.height - 4, { button: "right" });
  await expect(menu(page)).toBeVisible();
  const popup = await menu(page).boundingBox();
  const viewport = page.viewportSize();
  if (popup === null || viewport === null) throw new Error("no menu or viewport box");
  expect(popup.x).toBeGreaterThanOrEqual(0);
  expect(popup.y).toBeGreaterThanOrEqual(0);
  expect(popup.x + popup.width).toBeLessThanOrEqual(viewport.width);
  expect(popup.y + popup.height).toBeLessThanOrEqual(viewport.height);
});

test("a program that tracks the mouse gets the right-click; Shift+right-click opens the menu anyway", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await startMouseTracking(page, terminal);
  await terminal.click({ button: "right", position: { x: 40, y: 40 } });
  // Button 2 is the right button in an SGR report.
  await expect(terminal).toContainText(/\^\[\[<2;\d+;\d+M/, { timeout: 15_000 });
  await expect(menu(page)).toBeHidden();
  await terminal.click({ button: "right", modifiers: ["Shift"], position: { x: 40, y: 40 } });
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await stopMouseTracking(page);
});
