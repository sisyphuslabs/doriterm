// Scrolling a phone's terminal moves nothing the input field depends on: the field sits in the scrolled content's own
// coordinates. Placing it again on every frame of a scroll measured the terminal right after the frame's render had
// written it, which laid the page out once per frame of a touch scroll (#3180). The field is still placed at every
// render, where the cursor is; only the measuring of a place that did not move is gone.
import { expect, test } from "./fixtures.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";

test.use({ serviceWorkers: "block", ...PHONE });

/** How far a count of cells is from a whole one: a layout offset carries float error on either side (0.9999996 is one). */
const offWhole = (cells: number): number => Math.abs(cells - Math.round(cells));

test("scrolling the terminal's history measures nothing to place its input field, which stays at the cursor", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const measure = Element.prototype.getBoundingClientRect;
    const seen = { count: 0, on: false };
    Object.assign(window, { __terminalMeasures: seen });
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      if (seen.on && this.matches("[data-terminal]")) seen.count += 1;
      return measure.call(this);
    };
  });
  const terminal = await openPhoneTerminal(page);
  await page.keyboard.type("seq -f 'history line %g' 1 400\n");
  await expect(terminal).toContainText("history line 400", { timeout: 15_000 });
  await expect.poll(() => terminal.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1000);
  // Output has settled: two frames pass before the scroll begins.
  await terminal.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await leaveEndAsReader(terminal);

  const measured = await terminal.evaluate(async (el) => {
    const seen = Reflect.get(window, "__terminalMeasures") as { count: number; on: boolean };
    seen.count = 0;
    seen.on = true;
    for (let step = 0; step < 30; step++) {
      el.scrollTop -= 30;
      // oxlint-disable-next-line no-await-in-loop -- one scroll step per frame, as a finger moves it
      await new Promise((done) => requestAnimationFrame(done));
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    seen.on = false;
    return seen.count;
  });
  expect(measured).toBe(0);

  // The field is where a fresh measurement of the grid's first row and the cursor puts it.
  const place = await terminal.evaluate((el) => {
    const field = el.querySelector("textarea");
    const row = el.querySelector(".term-row:not(.term-scrollback-row)");
    if (field === null || row === null) return null;
    const host = el.getBoundingClientRect();
    const first = row.getBoundingClientRect();
    return {
      left: Number.parseFloat(field.style.left) - (first.left - host.left - el.clientLeft + el.scrollLeft),
      top: Number.parseFloat(field.style.top) - (first.top - host.top - el.clientTop + el.scrollTop),
      cell: Number.parseFloat(el.style.getPropertyValue("--term-cell-width")),
      row: first.height,
    };
  });
  expect(place).not.toBeNull();
  // The offset from the first row is whole cells: the cursor's column and row.
  expect(offWhole((place?.left ?? 0) / (place?.cell ?? 1))).toBeLessThan(0.01);
  expect(offWhole((place?.top ?? 0) / (place?.row ?? 1))).toBeLessThan(0.01);
});
