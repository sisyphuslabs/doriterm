import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { HANGEUL, typeHangul } from "./hangul-edits.ts";
import { openPhoneTerminal, PHONE, resizeSeen, showKeyboard } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

/**
 * The syllable still being typed, drawn by the preedit overlay, against the committed cell it belongs beside: "" when
 * the overlay sits on the cursor's next cells with the row's own height, and its wide glyph has the committed cell's
 * size and ink. The field below it holds the text for the keyboard and paints none of it, so what is drawn is the
 * overlay's own boxes, measured against the grid's (#3071 follow-up: the field's own raster is not the drawing).
 */
async function composingBox(terminal: Locator): Promise<string> {
  return terminal.evaluate((element) => {
    const overlay = element.querySelector(".term-preedit");
    const committed = [...element.querySelectorAll(".term-row:not(.term-preedit) .term-wide")].find(
      (each) => each.textContent === "\u{D55C}",
    );
    if (!(element instanceof HTMLElement)) return "no element";
    if (committed === undefined) return "no committed \u{D55C} cell";
    if (overlay === null) return "no overlay: the syllable is not drawn as cells";
    const glyph = overlay.querySelector("span");
    if (glyph === null) return "overlay draws no glyph";
    const cellBox = committed.getBoundingClientRect();
    const cellInk = document.createRange();
    cellInk.selectNodeContents(committed);
    const cellInkBox = cellInk.getBoundingClientRect();
    const box = overlay.getBoundingClientRect();
    const ink = document.createRange();
    ink.selectNodeContents(glyph);
    const inkBox = ink.getBoundingClientRect();
    const drawn = getComputedStyle(glyph);
    const cellFont = getComputedStyle(committed);
    const problems: string[] = [];
    if (Math.abs(box.y - cellBox.y) > 0.5) problems.push(`overlay y ${box.y} vs cell y ${cellBox.y}`);
    if (Math.abs(box.height - cellBox.height) > 0.5)
      problems.push(`overlay h ${box.height} vs cell h ${cellBox.height}`);
    if (Math.abs(box.x - (cellBox.x + cellBox.width)) > 0.75)
      problems.push(`overlay x ${box.x} vs next cell x ${cellBox.x + cellBox.width}`);
    if (Math.abs(box.width - cellBox.width) > 0.75) problems.push(`overlay w ${box.width} vs cell w ${cellBox.width}`);
    if (Math.abs(inkBox.height - cellInkBox.height) > 1)
      problems.push(`ink h ${inkBox.height} vs cell ink h ${cellInkBox.height}`);
    if (Math.abs(inkBox.width - cellInkBox.width) > 1)
      problems.push(`ink w ${inkBox.width} vs cell ink w ${cellInkBox.width}`);
    if (drawn.fontSize !== cellFont.fontSize) problems.push(`font ${drawn.fontSize} vs cell ${cellFont.fontSize}`);
    return problems.join("; ");
  });
}

test("iphone: the syllable still being typed is drawn by the overlay on the cells of a committed one", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page, 390);
  const field = terminal.getByRole("textbox");
  await page.keyboard.type("cat\r");
  // \u{D55C} is committed into the grid; \u{3131} is the syllable still being typed after it.
  await typeHangul(field, "iphone", HANGEUL.slice(0, 4));
  await expect(terminal.locator(".term-grid .term-wide", { hasText: "\u{D55C}" }).first()).toBeVisible();
  await expect.poll(() => composingBox(terminal)).toBe("");
  await showKeyboard(page, 336);
  await expect.poll(() => composingBox(terminal)).toBe("");
  await resizeSeen(page, { width: 360, height: 844 });
  await expect.poll(() => composingBox(terminal)).toBe("");
});
