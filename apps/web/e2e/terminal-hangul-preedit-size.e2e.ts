import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { HANGEUL, typeHangul } from "./hangul-edits.ts";
import { openPhoneTerminal, PHONE, resizeSeen, showKeyboard } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

/**
 * The size the syllable still being typed is drawn at, against the size the grid draws a committed syllable at: "" when
 * the field that draws it (WebKit's Korean keyboard sends no composition events, so the field paints the syllable
 * itself) is drawn at the committed cell's font size, with its family, letter spacing and weight.
 */
async function composingSize(terminal: Locator): Promise<string> {
  return terminal.evaluate((element) => {
    const field = element.querySelector("textarea");
    const cell = [...element.querySelectorAll(".term-grid .term-wide")].find((each) => each.textContent === "\u{D55C}");
    if (!(field instanceof HTMLTextAreaElement) || cell === undefined) return "no field or committed cell";
    const drawn = getComputedStyle(field);
    const grid = getComputedStyle(cell);
    // A touch screen's field may keep a 16px font for iOS and be scaled down to the drawn size: compare what is drawn.
    const scale = new DOMMatrix(drawn.transform === "none" ? undefined : drawn.transform).a;
    const size = Number.parseFloat(drawn.fontSize) * scale;
    const problems =
      Math.abs(size - Number.parseFloat(grid.fontSize)) > 0.05 ? [`size: field ${size}px, cell ${grid.fontSize}`] : [];
    for (const key of ["fontFamily", "letterSpacing", "fontWeight"] as const)
      if (drawn[key] !== grid[key]) problems.push(`${key}: field ${drawn[key]}, cell ${grid[key]}`);
    return problems.join("; ");
  });
}

test("iphone: the syllable still being typed is drawn at the size of a committed one, before and after a resize", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page, 390);
  const field = terminal.getByRole("textbox");
  await page.keyboard.type("cat\r");
  // 한 is committed into the grid; ㄱ is the syllable still being typed after it.
  await typeHangul(field, "iphone", HANGEUL.slice(0, 4));
  await expect(terminal.locator(".term-grid .term-wide", { hasText: "\u{D55C}" }).first()).toBeVisible();
  await expect.poll(() => composingSize(terminal)).toBe("");
  await showKeyboard(page, 336);
  await expect.poll(() => composingSize(terminal)).toBe("");
  await resizeSeen(page, { width: 360, height: 844 });
  await expect.poll(() => composingSize(terminal)).toBe("");
});
