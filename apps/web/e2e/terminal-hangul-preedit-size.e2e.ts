import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { HANGEUL, typeHangul } from "./hangul-edits.ts";
import { openPhoneTerminal, PHONE, resizeSeen, showKeyboard } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

/**
 * What the field that holds the syllable still being typed paints, while the preedit overlay draws it: "" when the
 * field keeps the touch font floor that stops iOS zooming the page as it focuses (#1380) and paints none of its own
 * text, caret or background, and nothing scales it, so its raster cannot decide the drawn glyph's size or place
 * (#3071). The drawing itself is measured against the committed cell by terminal-hangul-preedit-box.e2e.ts.
 */
async function fieldPaintsNothing(terminal: Locator): Promise<string> {
  return terminal.evaluate((element) => {
    const field = element.querySelector("textarea");
    if (!(field instanceof HTMLTextAreaElement)) return "no field";
    const drawn = getComputedStyle(field);
    const problems: string[] = [];
    if (Number.parseFloat(drawn.fontSize) < 16) problems.push(`font-size: ${drawn.fontSize} is under the zoom floor`);
    if (drawn.transform !== "none") problems.push(`transform: ${drawn.transform}`);
    if (drawn.backgroundColor !== "rgba(0, 0, 0, 0)") problems.push(`background: ${drawn.backgroundColor} paints`);
    for (const key of ["color", "caretColor"] as const)
      if (drawn[key] !== "rgba(0, 0, 0, 0)") problems.push(`${key}: ${drawn[key]} paints`);
    return problems.join("; ");
  });
}

test("iphone: the field under a syllable being typed paints nothing and keeps the zoom floor, before and after a resize", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page, 390);
  const field = terminal.getByRole("textbox");
  await page.keyboard.type("cat\r");
  // \u{D55C} is committed into the grid; \u{3131} is the syllable still being typed after it.
  await typeHangul(field, "iphone", HANGEUL.slice(0, 4));
  await expect(terminal.locator(".term-grid .term-wide", { hasText: "\u{D55C}" }).first()).toBeVisible();
  await expect.poll(() => fieldPaintsNothing(terminal)).toBe("");
  await showKeyboard(page, 336);
  await expect.poll(() => fieldPaintsNothing(terminal)).toBe("");
  await resizeSeen(page, { width: 360, height: 844 });
  await expect.poll(() => fieldPaintsNothing(terminal)).toBe("");
});
