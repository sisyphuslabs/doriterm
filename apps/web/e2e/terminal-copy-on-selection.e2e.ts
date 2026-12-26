import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { reportedRows, startMouseTracking, stopMouseTracking } from "./mouse-tracking.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { pressShortcut } from "./platform-keys.ts";
import { disableCopyTrim, enableCopyOnSelection, openTerminalSettings } from "./terminal-settings.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

const BEFORE = "clipboard-before-selection";
const SELECTED = "copy-42-selected ";
const ROW = `${SELECTED}end`;
/** The selection as Copy leaves it with clipboard-trim-trailing-spaces on (the default): no space after the last glyph. */
const TRIMMED = "copy-42-selected";
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.beforeEach(async ({ page }) => {
  // As in the clipboard-refusal specs, replace only the browser clipboard API. Each page owns its clipboard.
  await page.addInitScript((initial) => {
    let text = initial;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  }, BEFORE);
});

async function terminalWithText(page: Page): Promise<Locator> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo copy-$((6*7))-selected end");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(new RegExp(`${ROW}[\\s\\S]*\\$`), { timeout: 15_000 });
  return terminal;
}

async function textBounds(terminal: Locator) {
  return terminal.evaluate(
    (root, { row, selected }) => {
      const line = [...root.querySelectorAll(".term-row")].find((candidate) => candidate.textContent?.includes(row));
      if (line === undefined) throw new Error("the output line is not in the live terminal grid");
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(selected) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + selected.length);
        const box = range.getBoundingClientRect();
        return { left: box.left + 1, right: box.right - 1, y: box.top + box.height / 2 };
      }
      throw new Error("the output line has no selectable text");
    },
    { row: ROW, selected: SELECTED },
  );
}

async function startSelection(page: Page, terminal: Locator): Promise<void> {
  const box = await textBounds(terminal);
  await page.mouse.move(box.left, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right, box.y, { steps: 8 });
  await expect.poll(() => page.evaluate(() => getSelection()?.toString() ?? "")).toBe(SELECTED);
}

test("Terminal settings shows Copy on selection's plain label and its Ghostty key", async ({ page }) => {
  await page.goto("/");
  await openTerminalSettings(page);
  const row = page.locator("[data-setting-row]").filter({ hasText: "Copy on selection" });
  await expect(row).toContainText("Copy on selection");
  await expect(row).toContainText("copy-on-select");
});

test("Copy on selection is off by default: a drag leaves the seeded clipboard untouched", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  expect(await clipboard(page)).toBe(BEFORE);
});

test("Copy on selection persists in Terminal settings and copies the mouseup selection trimmed as Copy does", async ({
  page,
}) => {
  await terminalWithText(page);
  await enableCopyOnSelection(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Copy on selection", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Close settings" }).first().click();
  const terminal = page.locator("[data-terminal]");
  await expect(terminal).toContainText(ROW, { timeout: 15_000 });
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  await expect.poll(() => clipboard(page)).toBe(TRIMMED);
});

test("with trim off, Copy on selection keeps the selection's trailing spaces", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  await disableCopyTrim(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  await expect.poll(() => clipboard(page)).toBe(SELECTED);
});

test("with Copy on selection on, a plain click leaves the seeded clipboard untouched", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  const box = await textBounds(terminal);
  await page.mouse.click(box.left, box.y);
  expect(await clipboard(page)).toBe(BEFORE);
});

test("with Copy on selection on, clearing the selection before mouseup writes nothing", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.mouse.up();
  expect(await clipboard(page)).toBe(BEFORE);
});

/** Everything written to the clipboard from now on; `taken()` gives what was, and starts over. */
async function recordCopies(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const copies: string[] = [];
    Reflect.set(window, "copies", copies);
    navigator.clipboard.writeText = async (text: string) => void copies.push(text);
  });
  return () => page.evaluate(() => (Reflect.get(window, "copies") as string[]).splice(0));
}

/** Prints each word on a line of its own; gives the point over a cell of a word's line, its first cell being 0. */
async function printWords(page: Page, terminal: Locator, words: readonly string[]) {
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`printf 'word %s end\\n' ${words.map((word) => `'${word}'`).join(" ")}`);
  await page.keyboard.press("Enter");
  return async (word: string, column: number): Promise<{ readonly x: number; readonly y: number }> => {
    const row = terminal
      .locator(".term-row")
      .filter({ hasText: `word ${word} end` })
      .first();
    const box = await row.boundingBox();
    if (box === null) throw new Error(`${word} is not on the screen`);
    const cell = await row.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
    );
    return { x: box.x + ("word ".length + column + 0.5) * cell, y: box.y + box.height / 2 };
  };
}

test("with Copy on selection on, a double-click copies the word it highlights, once, and a triple-click the line (#5103)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await enableCopyOnSelection(page);
  // Words the terminal keeps whole and the browser, on its own, would split or miss.
  const words = ["가나다라", "日本語テスト", "ok😀done", "link가나tail", "src/app/main.ts", "me@example.com"] as const;
  const over = await printWords(page, terminal, words);
  const taken = await recordCopies(page);
  const clicked = async (word: string, clickCount: number): Promise<string[]> => {
    const { x, y } = await over(word, 1);
    await page.mouse.click(x, y, { clickCount });
    // The copy is made in the click itself; a second one would be in by the frame after it.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return taken();
  };
  expect([
    await clicked(words[0], 2),
    await clicked(words[1], 2),
    await clicked(words[2], 2),
    await clicked(words[3], 2),
    await clicked(words[4], 2),
    await clicked(words[5], 2),
  ]).toEqual(words.map((word) => [word]));
  expect((await clicked(words[0], 3)).at(-1)).toBe(`word ${words[0]} end`);
  // The space between two words is nothing to copy: the clipboard keeps what it has.
  const { x, y } = await over(words[0], -1);
  await page.mouse.dblclick(x, y);
  expect(await clicked(words[1], 1)).toEqual([]);
});

test("a double-click carried on into a drag copies what stays highlighted; one that a program takes copies nothing (#5103)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await enableCopyOnSelection(page);
  const over = await printWords(page, terminal, ["one-1 two-2"]);
  const taken = await recordCopies(page);
  const [from, to] = [await over("one-1 two-2", 1), await over("one-1 two-2", 8)];
  await page.mouse.click(from.x, from.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up({ clickCount: 2 });
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, "copies") as string[]).length)).toBe(1);
  const [dragged] = await taken();
  await pressShortcut(page, "terminal.copy");
  await expect.poll(taken).toEqual([dragged]);

  await terminal.getByRole("textbox").focus();
  await startMouseTracking(page, terminal);
  await taken();
  const { x, y } = await over("one-1 two-2", 1);
  await page.mouse.dblclick(x, y);
  // Both presses reached the program, and only the program.
  await expect.poll(async () => (await reportedRows(terminal)).length).toBeGreaterThanOrEqual(4);
  expect(await taken()).toEqual([]);
  await stopMouseTracking(page);
});
