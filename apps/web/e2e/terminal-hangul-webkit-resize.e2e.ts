import type { Locator, Page } from "@playwright/test";
import { coreSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { HANGEUL, typeHangul } from "./hangul-edits.ts";
import { openPhoneTerminal, PHONE, resizeSeen, showKeyboard } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

// The shell reads one line and prints its bytes in hex, run together and ended by a mark.
const READ_LINE = "IFS= read -r l; printf '%s' \"$l\" | od -An -tx1 | tr -d ' \\n'; echo :end\r";

/**
 * Where the syllable still being typed is drawn, against the cell it belongs in: "" when the terminal's field sits on
 * the cursor's cell, takes three cells there (the syllable's two and one for the caret, cut at the row's end) and shows
 * its text from that syllable on, so no part of the syllable before it is drawn at the cursor. WebKit's Korean keyboard
 * keeps the run's earlier syllables in the field, which must not show them; the width they take is measured here in the
 * field's own font, apart from the page's own measure.
 */
async function composingAtCursor(terminal: Locator, pending: string): Promise<string> {
  const cols = Number(coreSize((await terminal.getAttribute("data-terminal")) ?? "").split(" ")[1]);
  return terminal.evaluate(
    (element, { syllable, cols: gridCols }) => {
      const field = element.querySelector("textarea");
      const cursor = element.querySelector(".term-cursor");
      const row = cursor?.closest(".term-row");
      if (!(field instanceof HTMLTextAreaElement) || cursor === null || row == null) return "no field or cursor";
      if (!field.value.endsWith(syllable)) return `the field holds ${JSON.stringify(field.value)}`;
      const cell = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
      const at = cursor.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      const col = Math.round((at.left - row.getBoundingClientRect().left) / cell);
      const font = getComputedStyle(field);
      const probe = document.createElement("span");
      probe.style.cssText =
        "position:absolute;visibility:hidden;white-space:pre;font-kerning:none;font-variant-ligatures:none";
      probe.style.font = font.font;
      // The shorthand reads "" when a longhand has no shorthand form: the size and face are copied one by one.
      probe.style.fontFamily = font.fontFamily;
      probe.style.fontSize = font.fontSize;
      probe.style.fontWeight = font.fontWeight;
      probe.style.letterSpacing = font.letterSpacing;
      probe.textContent = field.value.slice(0, field.value.length - syllable.length);
      element.appendChild(probe);
      const before = probe.getBoundingClientRect().width;
      probe.remove();
      const shift = before + Number.parseFloat(font.textIndent) - field.scrollLeft;
      const problems = [
        Math.abs(box.left - at.left) > 0.5 || Math.abs(box.top - at.top) > 0.5
          ? `field at ${box.left},${box.top}, cursor at ${at.left},${at.top}`
          : "",
        Math.abs(box.width - Math.min(3, gridCols - col) * cell) > 0.5
          ? `field ${box.width}px wide at col ${col} of ${gridCols}, cell ${cell}px`
          : "",
        Math.abs(shift) > 1
          ? `the syllable is drawn ${shift}px right of the field's left edge, past the text before it`
          : "",
      ];
      return problems.filter((problem) => problem !== "").join("; ");
    },
    { syllable: pending, cols },
  );
}

async function expectComposingAtCursor(terminal: Locator, pending: string): Promise<void> {
  await expect.poll(() => composingAtCursor(terminal, pending), { timeout: 10_000 }).toBe("");
}

/** The pty size the core holds once the view has sent its grid: the column count the next steps lay out against. */
async function settledCols(page: Page, terminal: Locator, width: number): Promise<number> {
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  if (page.viewportSize()?.width !== width) await resizeSeen(page, { width, height: 844 });
  const columns = (): number => Number(coreSize(address).split(" ")[1]);
  // The columns the pane's box fits once the terminal has taken that box: a live width change holds the terminal's box
  // until it settles (window-resize.ts), and the grid follows it then.
  const fits = (): Promise<number> =>
    terminal.evaluate((element) =>
      element.getBoundingClientRect().width === element.parentElement?.getBoundingClientRect().width
        ? Math.floor(element.clientWidth / Number.parseFloat(element.style.getPropertyValue("--term-cell-width")))
        : Number.NaN,
    );
  await expect.poll(async () => (await fits()) - columns(), { timeout: 10_000 }).toBeLessThanOrEqual(1);
  return columns();
}

test("iphone: a syllable still being typed stays drawn at the cursor, from that syllable on, while the terminal resizes", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page, 360);
  const narrow = await settledCols(page, terminal, 360);
  const wide = await settledCols(page, terminal, 390);
  expect(wide).toBeGreaterThan(narrow);
  await page.keyboard.type(READ_LINE);
  const field = terminal.getByRole("textbox");
  // The syllable still being typed ends up two cells from the narrow grid's end: there the field is cut to two cells.
  const typed = "x".repeat(narrow - 4);
  await page.keyboard.type(typed);
  // 한 is sent and stays in the field; ㄱ is the syllable still being typed after it.
  await typeHangul(field, "iphone", HANGEUL.slice(0, 4));
  await expect(terminal).toContainText(`${typed}한`);
  await expectComposingAtCursor(terminal, "ㄱ");

  // The keyboard's suggestion bar comes and goes, and the keyboard settles: the grid's rows change under the syllable.
  await showKeyboard(page, 380);
  await expectComposingAtCursor(terminal, "ㄱ");
  await showKeyboard(page, 300);
  await expectComposingAtCursor(terminal, "ㄱ");
  await showKeyboard(page, 336);
  await expectComposingAtCursor(terminal, "ㄱ");
  // A narrower terminal: the field is cut to the two cells left at the row's end.
  await resizeSeen(page, { width: 360, height: 844 });
  await expectComposingAtCursor(terminal, "ㄱ");

  await page.keyboard.press("Enter");
  const hex = Buffer.from(`${typed}한ㄱ`).toString("hex");
  await expect(terminal).toContainText(`${hex}:end`, { timeout: 10_000 });
});
