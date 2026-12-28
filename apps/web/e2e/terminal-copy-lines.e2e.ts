// Copying several selected lines keeps each on a line of its own, whichever way they were selected and copied.
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { commandModifier, pressShortcut } from "./platform-keys.ts";
import { disableCopyTrim, enableCopyOnSelection } from "./terminal-settings.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });

const LINES = "one\nsecond two\n\nfourth";
const clipboard = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

/** A terminal showing four lines, the third empty, and the drag from "one" on the first to "fourth" on the last. */
async function fourLines(page: Page): Promise<{ terminal: Locator; select: () => Promise<void> }> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("clear; printf 'first one\\nsecond two\\n\\nfourth four\\n'");
  await page.keyboard.press("Enter");
  const row = (text: string): Locator => terminal.locator(".term-row").filter({ hasText: new RegExp(`^${text}`) });
  await expect(row("fourth four")).toBeVisible({ timeout: 15_000 });
  const at = async (text: string, cells: number): Promise<[number, number]> => {
    const box = await row(text).boundingBox();
    const cell = await row(text).evaluate((element) =>
      parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
    );
    if (box === null) throw new Error(`"${text}" is not on the screen`);
    return [box.x + cells * cell, box.y + box.height / 2];
  };
  const select = async (): Promise<void> => {
    await page.mouse.move(...(await at("first one", 6.1)));
    await page.mouse.down();
    await page.mouse.move(...(await at("fourth four", 6.3)), { steps: 8 });
    await page.mouse.up();
    await expect(terminal.locator(".term-selection-cells > div")).not.toHaveCount(0);
    await expect(terminal.getByRole("textbox")).toBeFocused();
  };
  return { terminal, select };
}

test("a drag over several lines copies each on its own line: the shortcut, the copy key and the menu", async ({
  page,
}) => {
  const { terminal, select } = await fourLines(page);
  const reset = (): Promise<void> => page.evaluate(() => navigator.clipboard.writeText("before"));
  await select();
  await reset();
  await pressShortcut(page, "terminal.copy");
  await expect.poll(() => clipboard(page)).not.toBe("before");
  expect.soft(await clipboard(page), "the Copy shortcut").toBe(LINES);
  await reset();
  await page.keyboard.press((await commandModifier(page)) === "super" ? "Meta+KeyC" : "Control+KeyC");
  await expect.poll(() => clipboard(page)).not.toBe("before");
  expect.soft(await clipboard(page), "the copy key").toBe(LINES);
  // Ctrl+C lets the selection go once it is copied (#5109).
  await select();
  await reset();
  await terminal.locator(".term-row").filter({ hasText: "second two" }).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Copy" }).first().click();
  await expect.poll(() => clipboard(page)).not.toBe("before");
  expect.soft(await clipboard(page), "the menu").toBe(LINES);
});

test("a Shift drag over several lines copies each on its own line, on selection too", async ({ page }) => {
  const { select } = await fourLines(page);
  await enableCopyOnSelection(page);
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await page.keyboard.down("Shift");
  await select();
  await page.keyboard.up("Shift");
  await expect.poll(() => clipboard(page)).toBe(LINES);
});

test("a line the terminal wrapped is copied as one line", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  const long = "ab/".repeat(100);
  await page.keyboard.type("clear; printf 'ab/%.0s' $(seq 100); echo; echo last");
  await page.keyboard.press("Enter");
  const last = terminal.locator(".term-row").filter({ hasText: /^last/ });
  await expect(last).toBeVisible({ timeout: 15_000 });
  const first = await terminal.locator(".term-row").filter({ hasText: /^ab\// }).first().boundingBox();
  const end = await last.boundingBox();
  if (first === null || end === null) throw new Error("the lines are not on the screen");
  await page.mouse.move(first.x + 1, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width - 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
  await pressShortcut(page, "terminal.copy");
  await expect.poll(() => clipboard(page)).toBe(`${long}\nlast`);
});

test("with trim off, each line keeps the blanks that were selected after it", async ({ page }) => {
  const { select } = await fourLines(page);
  await disableCopyTrim(page);
  await select();
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await pressShortcut(page, "terminal.copy");
  await expect.poll(() => clipboard(page)).not.toBe("before");
  const lines = (await clipboard(page)).split("\n");
  expect(lines.map((line) => line.trimEnd())).toEqual(LINES.split("\n"));
  const [one = "", two = "", empty = ""] = lines;
  expect(two.length).toBeGreaterThan("second two".length);
  expect([one.length, empty.length]).toEqual([two.length - "first ".length, two.length]);
});

test("a selection over a row that the page changed still copies line by line", async ({ page }) => {
  const { terminal, select } = await fourLines(page);
  // As a page translator or an extension does to a row's text.
  await terminal
    .locator(".term-row")
    .filter({ hasText: /^second two/ })
    .evaluate((row) => row.append("!"));
  await select();
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await pressShortcut(page, "terminal.copy");
  await expect.poll(() => clipboard(page)).not.toBe("before");
  expect(await clipboard(page)).toMatch(/^one\nsecond two +!\n\nfourth$/);
});

/** Where `target` is. A split fits the terminal again, which builds its rows anew: one asked for meanwhile has no box. */
async function boxOf(target: Locator) {
  let box = await target.boundingBox();
  await expect.poll(async () => (box = await target.boundingBox())).not.toBeNull();
  if (box === null) throw new Error("it is not laid out");
  return box;
}

test("a drag let go over the pane beside it copies this terminal's text to its end, and none of the other's", async ({
  page,
}) => {
  const { terminal } = await fourLines(page);
  await pressShortcut(page, "pane.split:right");
  const panes = page.locator(".wterm");
  await expect(panes).toHaveCount(2);
  await expect(panes.last()).toContainText("$", { timeout: 15_000 });
  const start = await boxOf(
    terminal
      .locator(".term-row")
      .filter({ hasText: /^second two/ })
      .last(),
  );
  const beside = await boxOf(panes.last());
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await page.mouse.move(start.x + 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(beside.x + beside.width / 2, beside.y + 12, { steps: 12 });
  await page.mouse.up();
  await pressShortcut(page, "terminal.copy");
  await expect.poll(() => clipboard(page)).toMatch(/^second two\n\nfourth/);
});
