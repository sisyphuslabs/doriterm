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

/**
 * How long a wait on the shell's echo may take: it is a round trip through the host and the core, which a loaded runner
 * stretches past expect's 5 s as it does the first prompt's (openPhoneTerminal). Each wait returns once the echo lands.
 */
const SHELL_ECHO = { timeout: 15_000 };

/** The keyboard's space, which commits the syllable being typed. */
async function commitWithSpace(field: Locator): Promise<void> {
  await field.evaluate((element) => {
    if (!(element instanceof HTMLTextAreaElement)) throw new Error("not a text field");
    element.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertText", data: " " }));
    element.setRangeText(" ", element.selectionStart, element.selectionEnd, "end");
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: " " }));
  });
}

/** The grid's text up to its cursor, rows joined by newlines: what the shell has echoed, not keys only predicted. */
function screenToCursor(terminal: Locator): Promise<string> {
  return terminal.evaluate((element) => {
    const cursor = element.querySelector(".term-grid .term-cursor")?.getBoundingClientRect();
    const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
    if (cursor === undefined || !(cell > 0)) return "";
    return [...element.querySelectorAll(".term-grid .term-row")]
      .map((row) => ({ box: row.getBoundingClientRect(), text: row.textContent ?? "" }))
      .filter(({ box }) => box.top < cursor.bottom - 1)
      .toSorted((one, other) => one.box.top - other.box.top)
      .map(({ box, text }) =>
        box.bottom > cursor.top + 1 ? text.slice(0, Math.round((cursor.left - box.left) / cell)) : text.trimEnd(),
      )
      .join("\n");
  });
}

/**
 * Types `keys` and returns once the shell has echoed them as `echo`, ending at the grid's cursor. A composition started
 * before then is placed at the cursor as it is, and moves when the echo lands, which can fall between a spec reading the
 * preedit's cells and screenshotting them: the screenshot then measures the echoed text under them (#3531).
 */
async function typeEchoed(page: Page, terminal: Locator, keys: string, echo: string): Promise<void> {
  await page.keyboard.type(keys);
  const escaped = echo.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  await expect.poll(() => screenToCursor(terminal), SHELL_ECHO).toMatch(new RegExp(`${escaped}$`, "u"));
}

/** The phone terminal drawing with WebGL, at `width`, in a shell that echoes what is typed and prints nothing else. */
async function openGpuTerminal(page: Page, width: number): Promise<Locator> {
  await drawWithWebgl(page);
  const terminal = await openPhoneTerminal(page, width);
  await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  await typeEchoed(page, terminal, "cat\r", "$ cat\n");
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
  await expect.poll(() => committedCells(terminal, syllable), SHELL_ECHO).not.toBeNull();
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
      await typeEchoed(page, terminal, "echo ", "\necho ");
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

/**
 * The font-metrics probe (font-metrics.ts) measuring the face's advance a hair under its own: 2^-16 px under 10 px, as a
 * Linux runner's JetBrains Mono at 16.67 px measured it. The spacing that bridged that hair rounded wterm's cell up a
 * whole layout unit (10.015625 px), so a preedit placed by it sat off the atlas's glyph at the row's end.
 */
async function measureAdvanceAHairUnder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const own = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      const box = own.call(this);
      const parent = this.parentElement;
      const onWterm =
        parent?.classList.contains("wterm") === true ||
        (parent?.classList.contains("term-row") === true && parent.parentElement?.classList.contains("wterm") === true);
      const probe = this instanceof HTMLSpanElement && this.textContent === "W" && onWterm;
      return probe ? new DOMRect(box.x, box.y, box.width - 2 ** -16, box.height) : box;
    };
  });
}

for (const advance of ["as measured", "measured a hair under a layout unit"] as const) {
  test(`iphone 320, font advance ${advance}: \u{B77C} at the row's end, which wraps once committed, is drawn as committed`, async ({
    page,
  }) => {
    if (advance !== "as measured") await measureAdvanceAHairUnder(page);
    const terminal = await openGpuTerminal(page, 320);
    // wterm lays its DOM cells out at --term-cell-width; the atlas draws at the native cell. Overlays are placed by the
    // first, so the two must be the same width.
    const widths = await terminal.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.getPropertyValue("--term-cell-width"), style.getPropertyValue("--term-native-cell-width")];
    });
    expect(widths[0], "the DOM cell is the native cell").toBe(widths[1]);
    // The grid's own columns: a row renders one cell per column (core-size.ts). Its width over the cell width is no count
    // of them, as a cell can be a fraction of a pixel wider than the width the row was fitted to (#3531).
    const cols = await terminal.evaluate(
      (element) => element.querySelector(".term-grid .term-row:not(.term-scrollback-row)")?.textContent?.length ?? 0,
    );
    await typeEchoed(page, terminal, "x".repeat(cols - 1), `\n${"x".repeat(cols - 1)}`);
    const field = terminal.getByRole("textbox");
    await typeHangul(field, "iphone", RA);
    expectSame(
      "\u{B77C} wrapped",
      await composedThenCommitted(page, terminal, "\u{B77C}", () => commitWithSpace(field)),
    );
  });
}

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
