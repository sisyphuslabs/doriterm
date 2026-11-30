// Scrolling a phone's terminal moves nothing the input field depends on: the field sits in the scrolled content's own
// coordinates. Placing it again on every frame of a scroll read the terminal's geometry right after the frame's render
// had written it, which laid the page out once per frame of a touch scroll.
import { expect, test } from "./fixtures.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

test("scrolling the terminal's history does not measure the terminal to place its input field", async ({ page }) => {
  await page.addInitScript(() => {
    const measure = Element.prototype.getBoundingClientRect;
    const seen = { count: 0, on: false };
    Object.assign(window, { __terminalMeasures: seen });
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      if (seen.on && (this.matches("[data-terminal] .term-row:not(.term-scrollback-row)") || this.matches("[data-terminal]")))
        seen.count += 1;
      return measure.call(this);
    };
  });
  const terminal = await openPhoneTerminal(page);
  await page.keyboard.type("seq -f 'history line %g' 1 400\n");
  await expect(terminal).toContainText("history line 400", { timeout: 15_000 });
  const view = terminal;
  await expect.poll(() => view.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1000);
  // Output has settled: the last line stays the last across two frames before the scroll begins.
  await view.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

  const measured = await view.evaluate(async (el) => {
    const seen = (window as unknown as { __terminalMeasures: { count: number; on: boolean } }).__terminalMeasures;
    seen.count = 0;
    seen.on = true;
    for (let step = 0; step < 30; step++) {
      el.scrollTop -= 30;
      await new Promise((done) => requestAnimationFrame(done));
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    seen.on = false;
    return seen.count;
  });
  expect(measured).toBe(0);
});
