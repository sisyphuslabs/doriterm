import type { Locator, Page } from "@playwright/test";
import type { WTerm } from "@wterm/dom";
import { openBareTerminal } from "./bare-terminal.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { drawWithWebgl } from "./preedit-ink.ts";
import { enableCopyOnSelection } from "./terminal-settings.ts";

// #5109: beside a program that writes all the time a double-click selected nothing. The word drawn under the pointer at
// the press is the one selected and copied, and it stays while more output arrives.
endOwnTerminals();
test.use({ serviceWorkers: "block", viewport: { width: 1200, height: 700 } });

const WORD = "src/app/main.ts";
const forever = (step: string): string => `i=0; while :; do i=$((i+1)); ${step}; sleep 0.01; done`;
const PROGRAMS = [
  ["nothing moves", `printf 'open ${WORD} now\\n'; sleep 600`],
  ["another line changes", `printf 'open ${WORD} now\\n'; ${forever("printf '\\rcount %s ' $i")}`],
  ["a counter runs beside it", forever(`printf '\\ropen ${WORD} now %s ' $i`)],
  ["its line is drawn anew", forever(`printf '\\r\\033[%smopen ${WORD} now\\033[0m' $((31+i%2))`)],
  ["lines scroll by", forever(`printf 'open ${WORD} now %s\\n' $i`)],
] as const;

type Renderer = "dom" | "webgl";

/** A terminal running `program`, and what the page copied since. */
async function running(
  page: Page,
  program: string,
  renderer: Renderer = "dom",
): Promise<{ terminal: Locator; copied: () => Promise<string[]> }> {
  await page.addInitScript(() => {
    const copies: string[] = [];
    Reflect.set(window, "copies", copies);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => "", writeText: async (text: string) => void copies.push(text) },
    });
  });
  if (renderer === "webgl") await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(renderer === "webgl" ? 1 : 0);
  await enableCopyOnSelection(page);
  await terminal.getByRole("textbox").focus();
  // The title comes with the first output: on a canvas the page's own text stays behind while output keeps coming.
  await page.keyboard.type(`clear; printf '\\033]2;moving\\007'; ${program}`);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: /moving/ })).toBeVisible({ timeout: 15_000 });
  await tenFrames(page);
  return { terminal, copied: () => page.evaluate(() => Reflect.get(window, "copies") as string[]) };
}

/** The page's point over cell `column` of the screen's `line`: every program writes the word's line first. */
const over = (terminal: Locator, column: number, line = 0): Promise<{ x: number; y: number }> =>
  terminal.evaluate(
    (element, at) => {
      const row = element.querySelectorAll(".term-row:not(.term-scrollback-row)")[at.line];
      if (row === undefined) throw new Error("the screen has no such line");
      const box = row.getBoundingClientRect();
      const cell = parseFloat(getComputedStyle(row).getPropertyValue("--term-cell-width"));
      return { x: box.left + (at.column + 0.5) * cell, y: box.top + box.height / 2 };
    },
    { column, line },
  );

/** Ten more frames, in which a program that writes every 10 ms has drawn again and again. */
const tenFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const next = (left: number): unknown => (left === 0 ? resolve() : requestAnimationFrame(() => next(left - 1)));
        next(10);
      }),
  );

/** Presses `clicks` times over the word, as a hand does: the button stays down while the program goes on drawing. */
async function pressOver(page: Page, terminal: Locator, clicks: number, column = 6): Promise<void> {
  const { x, y } = await over(terminal, column);
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.mouse.down({ clickCount: 2 });
  await tenFrames(page);
  if (clicks < 3) return;
  await page.mouse.up({ clickCount: 2 });
  await page.mouse.down({ clickCount: 3 });
  await tenFrames(page);
}

const selected = (terminal: Locator): Promise<number> => terminal.locator(".term-selection-cells > div").count();

for (const [renderer, name, program] of (["dom", "webgl"] as const).flatMap((each) =>
  PROGRAMS.map(([title, script]) => [each, title, script] as const),
)) {
  test(`${renderer}: a double-click takes the whole word while ${name}`, async ({ page }) => {
    const { terminal, copied } = await running(page, program, renderer);
    await pressOver(page, terminal, 2);
    // Lines that scroll by take it out of view meanwhile.
    const stays = name !== "lines scroll by";
    if (stays) expect(await selected(terminal), "drawn from the press on").toBe(1);
    await page.mouse.up({ clickCount: 2 });
    await expect.poll(copied).toEqual([WORD]);
    await tenFrames(page);
    expect(await copied(), "copied once").toEqual([WORD]);
    if (stays) expect(await selected(terminal), "and it stays").toBe(1);
    await expect(terminal.getByRole("textbox")).toBeFocused();
  });

  test(`${renderer}: a triple click takes the line while ${name}`, async ({ page }) => {
    const { terminal, copied } = await running(page, program, renderer);
    await pressOver(page, terminal, 3);
    await page.mouse.up({ clickCount: 3 });
    await expect.poll(async () => (await copied()).at(-1)).toMatch(new RegExp(`^open ${WORD} now( \\d+)?$`));
  });
}

test("a drag from a double-click goes on by whole words, forth and back, while a counter runs beside it", async ({
  page,
}) => {
  const { terminal, copied } = await running(page, PROGRAMS[2][1]);
  await pressOver(page, terminal, 2);
  const now = await over(terminal, 21);
  await page.mouse.move(now.x, now.y, { steps: 4 });
  const open = await over(terminal, 1);
  await page.mouse.move(open.x, open.y, { steps: 4 });
  await page.mouse.up({ clickCount: 2 });
  await expect.poll(copied).toEqual([`open ${WORD}`]);
});

test("a double-click takes a word that wraps, and one of wide characters, whole", async ({ page }) => {
  const long = `open ${"src/".repeat(60)}main.ts`;
  const { terminal, copied } = await running(
    page,
    `printf '${long}\\n\\nopen src 한글경로/파일.ts 끝\\n'; ${forever("printf '\\rcount %s ' $i")}`,
  );
  const wide = await terminal.evaluate((element) => {
    const row = [...element.querySelectorAll(".term-row")].find((each) => each.textContent?.includes("파일"));
    if (row === undefined) throw new Error("the wide line is not drawn");
    const box = row.getBoundingClientRect();
    const cell = parseFloat(getComputedStyle(row).getPropertyValue("--term-cell-width"));
    // The right half of the second wide character.
    return { x: box.left + 12.5 * cell, y: box.top + box.height / 2 };
  });
  await page.mouse.dblclick(wide.x, wide.y);
  await expect.poll(copied).toEqual(["한글경로/파일.ts"]);
  const { x, y } = await over(terminal, 20);
  await page.mouse.dblclick(x, y);
  await expect.poll(async () => (await copied()).at(-1)).toBe(`${"src/".repeat(60)}main.ts`);
});

test("the word pressed between a write and its frame is held, and the canvas draws it on its own line as output scrolls", async ({
  page,
}) => {
  await openBareTerminal(page);
  const seen = await page.locator("#terminal").evaluate(async (element) => {
    const term: WTerm = Reflect.get(window, "__term");
    const view = window;
    const frames = (): Promise<void> =>
      new Promise((done) => view.requestAnimationFrame(() => view.requestAnimationFrame(() => done())));
    term.write("\x1b[2J\x1b[H1\r\n2\r\n3\r\n4\r\nopen src/app now\r\n6");
    await frames();
    const rows = [...element.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")];
    const box = rows[4]?.getBoundingClientRect();
    if (box === undefined) throw new Error("the terminal has no fifth row");
    const range = term.drawnUnit(box.left + 60, box.top + box.height / 2, "word");
    if (range === null) throw new Error("no word is drawn there");
    // Written and not drawn yet: the core is a line ahead of the screen as the word is pinned.
    term.write("\r\n7");
    const drawn: number[] = [];
    const pin = term.pinRange(range, () => {
      const row = pin?.range()?.startContainer.parentElement?.closest(".term-row");
      const live = [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")];
      drawn.push(row == null ? -2 : live.indexOf(row));
    });
    const text = range.toString();
    await frames();
    term.write("\r\n8");
    await frames();
    // Output that moves no line needs no text beside the canvas.
    const before = drawn.length;
    term.write("!");
    await frames();
    return { text, pinned: pin !== null, drawn, unmoved: drawn.length - before };
  });
  expect(seen).toEqual({ text: "src/app", pinned: true, drawn: [3, 2], unmoved: 0 });
});

test("a word that is no longer in its cells is not pinned to what came there instead", async ({ page }) => {
  await openBareTerminal(page);
  const pinned = await page.locator("#terminal").evaluate(async (element) => {
    const term: WTerm = Reflect.get(window, "__term");
    term.write("\x1b[2J\x1b[Hopen src/app now");
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const box = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
    if (box === undefined) throw new Error("the terminal has no row");
    const range = term.drawnUnit(box.left + 60, box.top + box.height / 2, "word");
    if (range?.toString() !== "src/app") throw new Error("the word is not drawn there");
    term.write("\rsomething else  ");
    return term.pinRange(range, () => undefined) !== null;
  });
  expect(pinned).toBe(false);
});
