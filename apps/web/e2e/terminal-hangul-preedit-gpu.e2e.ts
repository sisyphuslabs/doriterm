import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { typeHangul } from "./hangul-edits.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { committedCells, composingCells, drawWithWebgl, type Ink, inkMismatch, inkOf } from "./preedit-ink.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const RA = [
  ["\u{3139}", "\u{3139}"],
  ["\u{314F}", "\u{B77C}"],
] as const;
const HANGEUL = [
  ["\u{314E}", "\u{314E}"],
  ["\u{314F}", "\u{D558}"],
  ["\u{3134}", "\u{D55C}"],
  ["\u{3131}", "\u{D55C}\u{3131}"],
  ["\u{3161}", "\u{D55C}\u{AE00}"],
] as const;

/** The keyboard's space, which commits the syllable being typed. */
async function commitWithSpace(field: Locator): Promise<void> {
  await field.evaluate((element) => {
    if (!(element instanceof HTMLTextAreaElement)) throw new Error("not a text field");
    element.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertText", data: " " }));
    element.setRangeText(" ", element.selectionStart, element.selectionEnd, "end");
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: " " }));
  });
}

/** The phone terminal drawing with WebGL, at `width`, in a shell that echoes what is typed and prints nothing else. */
async function openGpuTerminal(page: Page, width: number): Promise<Locator> {
  await drawWithWebgl(page);
  const terminal = await openPhoneTerminal(page, width);
  await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  await page.keyboard.type("cat\r");
  return terminal;
}

/** The terminal's font at `px`, as a pinch leaves it: the grid, its wide-glyph sizes and the atlas follow. */
async function zoomTo(terminal: Locator, px: number): Promise<void> {
  await terminal.evaluate((element, size) => {
    if (!(element instanceof HTMLElement)) throw new Error("no terminal element");
    element.style.setProperty("--term-font-size", `${(size * 3) / 4}pt`);
    element.style.setProperty("--term-font-pixels", `${size}px`);
    window.dispatchEvent(new Event("resize"));
  }, px);
  await expect.poll(() => terminal.evaluate((element) => getComputedStyle(element).fontSize)).toBe(`${px}px`);
}

/** The composing glyph's ink, then the same syllable's once `commit` has committed it, wherever the grid put it. */
async function composedThenCommitted(page: Page, terminal: Locator, syllable: string, commit: () => Promise<void>) {
  await expect(terminal.locator(".term-preedit")).toHaveText(new RegExp(`${syllable}$`));
  const composing = await inkOf(page, await composingCells(terminal));
  await commit();
  await expect(terminal.locator(".term-preedit")).toHaveCount(0);
  await expect.poll(() => committedCells(terminal, syllable)).not.toBeNull();
  const cells = await committedCells(terminal, syllable);
  if (cells === null) throw new Error(`no committed ${syllable}`);
  return { composing, committed: await inkOf(page, cells) };
}

function expectSame(name: string, { composing, committed }: { composing: Ink; committed: Ink }): void {
  console.log(`${name}: ${JSON.stringify({ composing, committed })}`);
  expect(inkMismatch(composing, committed), name).toBe("");
}

for (const scheme of ["dark", "light"] as const) {
  test.describe(`${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("iphone 390: \u{B77C} at the line's start is drawn while composing as it is once committed", async ({
      page,
    }) => {
      const terminal = await openGpuTerminal(page, 390);
      const field = terminal.getByRole("textbox");
      await typeHangul(field, "iphone", RA);
      expectSame("\u{B77C}", await composedThenCommitted(page, terminal, "\u{B77C}", () => commitWithSpace(field)));
    });

    test("iphone 390: \u{AE00} of \u{D55C}\u{AE00} after a space, mid-line, is drawn while composing as once committed", async ({
      page,
    }) => {
      const terminal = await openGpuTerminal(page, 390);
      const field = terminal.getByRole("textbox");
      await page.keyboard.type("echo ");
      await typeHangul(field, "iphone", HANGEUL);
      expectSame("\u{AE00}", await composedThenCommitted(page, terminal, "\u{AE00}", () => commitWithSpace(field)));
    });
  });
}

test("iphone 320, zoomed: \u{B77C} at the line's start is drawn while composing as once committed", async ({
  page,
  browserName,
}) => {
  // Chromium shows its WebGL canvas a device pixel above the DOM rows once a row is a fractional number of device pixels
  // tall, whatever is drawn in it (a follow-up of #3341): this case measures the zoomed atlas on the iPhone's engine.
  test.skip(browserName !== "webkit", "Chromium's canvas sits a device pixel off DOM rows of a fractional height");
  const terminal = await openGpuTerminal(page, 320);
  await zoomTo(terminal, 21);
  const field = terminal.getByRole("textbox");
  await typeHangul(field, "iphone", RA);
  expectSame("\u{B77C} zoomed", await composedThenCommitted(page, terminal, "\u{B77C}", () => commitWithSpace(field)));
});

test("iphone 320: \u{B77C} at the row's end, which wraps once committed, is drawn as committed", async ({ page }) => {
  const terminal = await openGpuTerminal(page, 320);
  const cols = await terminal.evaluate((element) => {
    const row = element.querySelector(".term-grid .term-row");
    const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
    return row === null ? 0 : Math.round(row.getBoundingClientRect().width / cell);
  });
  await page.keyboard.type("x".repeat(cols - 1));
  const field = terminal.getByRole("textbox");
  await typeHangul(field, "iphone", RA);
  expectSame("\u{B77C} wrapped", await composedThenCommitted(page, terminal, "\u{B77C}", () => commitWithSpace(field)));
});

test("composition events: \u{D55C} composed by the input method is drawn as committed", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "CDP's Input.imeSetComposition is Chromium's");
  const terminal = await openGpuTerminal(page, 390);
  await terminal.getByRole("textbox").focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "\u{D55C}", selectionStart: 1, selectionEnd: 1 });
  expectSame(
    "\u{D55C} composed",
    await composedThenCommitted(page, terminal, "\u{D55C}", async () => {
      await cdp.send("Input.insertText", { text: "\u{D55C}" });
    }),
  );
  await cdp.detach();
});
