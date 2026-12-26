import { startKeyProbe, stopKeyProbe } from "../perf/key-probe.ts";
import { expect, test } from "./fixtures.ts";

for (const cursor of ["term-cursor", "term-cursor-blink"]) {
  test(`the typing probe follows the host's ${cursor} through a paint (#4058)`, async ({ page }) => {
    await page.setContent(`
      <style>
        .wterm { position: relative; --term-cell-width: 10px; width: 300px }
        .term-row { height: 23px }
        span { position: absolute; top: 0; left: 20px; width: 10px; height: 23px }
      </style>
      <div class="wterm" tabindex="0">
        <div class="term-grid"><div class="term-row">
          ${cursor === "term-cursor" ? '<span class="term-cursor"></span>' : ""}
        </div></div>
        ${cursor === "term-cursor-blink" ? '<span class="term-cursor-blink"></span>' : ""}
      </div>`);
    const terminal = page.locator(".wterm");
    await startKeyProbe(terminal, "keydown");
    await terminal.press("a");
    await terminal.locator(`.${cursor}`).evaluate((layer) => {
      layer.style.left = "30px";
    });
    const keys = await stopKeyProbe(terminal);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.text).toBe("a");
    expect(keys[0]?.echo).toBeGreaterThan(0);
    expect(keys[0]?.glyph).toBe(keys[0]?.echo);
  });
}

test("a prediction cursor alone cannot start the host echo clock", async ({ page }) => {
  await page.setContent(`<div class="wterm" style="--term-cell-width:10px">
    <div class="term-grid"><div class="term-row" style="height:23px"><span class="term-prediction-cursor">x</span></div></div>
  </div>`);
  await expect(startKeyProbe(page.locator(".wterm"), "keydown")).rejects.toThrow("no cursor");
});
