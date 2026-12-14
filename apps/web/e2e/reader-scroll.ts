import type { Locator } from "@playwright/test";
import { expect } from "./fixtures.ts";

export const fromEnd = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);

/** Waits for the rows a scroll brought into a terminal's view: the terminal draws them on the frame after it, so two. */
export const scrolledRowsDrawn = (terminal: Locator): Promise<void> =>
  terminal.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

/**
 * Takes a terminal's view up off its end as a reader does, with the wheel over it; with Shift held for a program that
 * reads the mouse, which takes a plain wheel at the end as its own. A view that follows output leaves its end only for
 * the reader's own scroll, and goes back there after a scroll a script makes (#3618); once off the end it follows no
 * more, and a script can put it anywhere in the history. A view with nothing to scroll (the alternate screen) has no end
 * to leave.
 */
export async function leaveEndAsReader(terminal: Locator, { shift = false } = {}): Promise<void> {
  if ((await terminal.evaluate((element) => element.scrollHeight - element.clientHeight)) <= 5) return;
  const page = terminal.page();
  await terminal.hover();
  if (shift) await page.keyboard.down("Shift");
  try {
    await page.mouse.wheel(0, -200);
  } finally {
    if (shift) await page.keyboard.up("Shift");
  }
  // The wheel's scroll can go on over several frames: the reader has left once the view comes to rest off the end.
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const top = await terminal.evaluate((element) => element.scrollTop);
      const resting = top === last;
      last = top;
      return resting && (await fromEnd(terminal)) > 5;
    })
    .toBe(true);
}

/** Moves a terminal's view `rows` rows up into its history as a reader does, and waits for the rows there to be drawn. */
export async function scrollUpAsReader(terminal: Locator, rows: number, { shift = false } = {}): Promise<void> {
  await leaveEndAsReader(terminal, { shift });
  await terminal.evaluate((element, count) => {
    const row = element.querySelector(".term-row");
    if (row === null) throw new Error("terminal has no row");
    element.scrollTop -= row.getBoundingClientRect().height * count;
  }, rows);
  await scrolledRowsDrawn(terminal);
}
