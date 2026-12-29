import { expect, test } from "./fixtures.ts";
import { inkOf } from "./preedit-ink.ts";

test.use({ deviceScaleFactor: 3 });

// A 31-device-pixel advance at 3x puts the last two cells at a fractional CSS position.
// The same five-pixel-wide mark in the two boxes must have the same centre and area.
test("the ink probe keeps device pixels at both ends of a 3x row (#4395)", async ({ page }) => {
  // Paint directly on the device grid. A CSS box can itself snap to a whole CSS pixel.
  await page.setContent(
    '<canvas width="960" height="120" style="position:absolute;inset:0;width:320px;height:40px"></canvas>',
  );
  await page.evaluate(() => {
    const paint = document.querySelector("canvas")?.getContext("2d");
    if (!paint) throw new Error("no canvas");
    paint.fillRect(45, 45, 15, 27);
    paint.fillRect(45 + 806, 45, 15, 27);
  });
  const box = { x: 10, y: 10, width: 62 / 3, height: 23 };
  const start = await inkOf(page, box);
  const end = await inkOf(page, { ...box, x: box.x + 806 / 3 });
  for (const ink of [start, end]) {
    expect(ink.x).toBeCloseTo(7.5, 2);
    expect(ink.y).toBeCloseTo(9.5, 2);
    expect(ink.mass).toBeCloseTo(45, 2);
  }
});
