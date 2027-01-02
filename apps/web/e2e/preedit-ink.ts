import type { Locator, Page } from "@playwright/test";

/**
 * A phone draws its terminal with WebGL (renderer-choice.ts: an iPhone's GPU passes), so a committed syllable is a glyph
 * from the WebGL atlas while the syllable still being typed is the preedit overlay's DOM text (use-preedit.ts). A headless
 * browser rasterizes WebGL in software and would draw with the DOM, so its GPU is reported as a phone's.
 */
export async function drawWithWebgl(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const UNMASKED_RENDERER = 0x9246;
    const own = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (this: WebGL2RenderingContext, name: GLenum): unknown {
      return name === UNMASKED_RENDERER ? "Apple GPU" : own.call(this, name);
    };
    const context = OffscreenCanvas.prototype.getContext;
    Object.defineProperty(OffscreenCanvas.prototype, "getContext", {
      value(this: OffscreenCanvas, kind: "webgl2", options?: WebGLContextAttributes) {
        return context.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false });
      },
    });
  });
}

/** Draws terminals with the DOM whatever GPU the browser reports: WebKit has WebGL2 even where Chromium has none. */
export async function drawWithDom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const context = OffscreenCanvas.prototype.getContext;
    Object.defineProperty(OffscreenCanvas.prototype, "getContext", {
      value(this: OffscreenCanvas, kind: "2d", options?: CanvasRenderingContext2DSettings) {
        return String(kind) === "webgl2" ? null : context.call(this, kind, options);
      },
    });
  });
}

export interface Cells {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A glyph's ink in its cells, in CSS px from their top left: where it is drawn, how far it reaches, and how much. */
export interface Ink {
  readonly x: number;
  readonly y: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly mass: number;
}

/**
 * The ink in a screenshot of `cells` (from a pixel inside their edges), from the cells' top left on its device pixel, measured against the colour most of its pixels have, so a glyph is measured alike
 * on the preedit's own ground and on the grid's.
 */
export async function inkOf(page: Page, cells: Cells): Promise<Ink> {
  // A pixel in from each side, where the preedit's ground no longer blends with the cell beside it, on whole device
  // pixels: a screenshot rounds a fractional clip, which would move what it measures by up to a device pixel.
  const ratio = await page.evaluate(() => devicePixelRatio);
  const snap = (at: number, round: (value: number) => number): number => round(at * ratio) / ratio;
  const left = snap(cells.x + 1, Math.ceil);
  const top = snap(cells.y + 1, Math.ceil);
  const clip = {
    x: left,
    y: top,
    width: snap(cells.x + cells.width - 1, Math.floor) - left,
    height: snap(cells.y + cells.height - 1, Math.floor) - top,
  };
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(
    async ({ data, width, dx, dy }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("no 2d context");
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const counts = new Map<number, number>();
      for (let at = 0; at < pixels.length; at += 4) {
        const colour = ((pixels[at] ?? 0) << 16) | ((pixels[at + 1] ?? 0) << 8) | (pixels[at + 2] ?? 0);
        counts.set(colour, (counts.get(colour) ?? 0) + 1);
      }
      const ground = [...counts].reduce((most, each) => (each[1] > most[1] ? each : most))[0];
      const away = (at: number): number =>
        Math.abs((pixels[at] ?? 0) - (ground >> 16)) +
        Math.abs((pixels[at + 1] ?? 0) - ((ground >> 8) & 255)) +
        Math.abs((pixels[at + 2] ?? 0) - (ground & 255));
      let most = 0;
      for (let at = 0; at < pixels.length; at += 4) most = Math.max(most, away(at));
      const scale = bitmap.width / width;
      const ink = { x: 0, y: 0, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity, mass: 0 };
      for (let y = 0; y < bitmap.height; y += 1)
        for (let x = 0; x < bitmap.width; x += 1) {
          const weight = away((y * bitmap.width + x) * 4) / most;
          ink.mass += weight;
          ink.x += weight * (x + 0.5);
          ink.y += weight * (y + 0.5);
          if (weight < 0.5) continue;
          ink.left = Math.min(ink.left, x);
          ink.right = Math.max(ink.right, x + 1);
          ink.top = Math.min(ink.top, y);
          ink.bottom = Math.max(ink.bottom, y + 1);
        }
      return {
        x: dx + ink.x / ink.mass / scale,
        y: dy + ink.y / ink.mass / scale,
        left: dx + ink.left / scale,
        right: dx + ink.right / scale,
        top: dy + ink.top / scale,
        bottom: dy + ink.bottom / scale,
        mass: ink.mass / scale / scale,
      };
    },
    // From the cells' origin on its device pixel, where both the page and the atlas start a glyph: two cells at different
    // fractions of a pixel (the row's end and the next row's start) are then measured alike.
    { data: png, width: clip.width, dx: left - snap(cells.x, Math.round), dy: top - snap(cells.y, Math.round) },
  );
}

/** The two cells the preedit's last glyph covers, with the preedit's underline lifted so the glyph alone is inked. */
export async function composingCells(terminal: Locator): Promise<Cells> {
  return terminal.evaluate((element) => {
    const overlay = element.querySelector<HTMLElement>(".term-preedit");
    const glyph = overlay?.lastElementChild;
    if (overlay == null || glyph == null) throw new Error("no preedit is drawn");
    overlay.style.textDecoration = "none";
    const { x, y, width, height } = glyph.getBoundingClientRect();
    return { x, y, width, height };
  });
}

/** The cells a string takes in the terminal: wide CJK syllables and emoji two, the rest one. */
function cellsOfText(text: string): number {
  let cells = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd);
    cells += wide ? 2 : 1;
  }
  return cells;
}

/** The two cells of the last committed `text` on the grid; null until the grid's rows hold it. */
export async function committedCells(terminal: Locator, text: string): Promise<Cells | null> {
  const found = await terminal.evaluate((element, wanted) => {
    const glyph = [...element.querySelectorAll(".term-grid .term-wide")].findLast(
      (each) => each.textContent === wanted,
    );
    if (glyph !== undefined) {
      const { x, y, width, height } = glyph.getBoundingClientRect();
      return { box: { x, y, width, height } };
    }
    for (const row of [...element.querySelectorAll<HTMLElement>(".term-grid .term-row")].toReversed()) {
      const content = row.textContent ?? "";
      const at = content.lastIndexOf(wanted);
      if (at < 0) continue;
      const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
      if (!(cell > 0)) return null;
      const { left, top, height } = row.getBoundingClientRect();
      return { left, top, height, cell, before: content.slice(0, at) };
    }
    return null;
  }, text);
  if (found === null) return null;
  if ("box" in found) return found.box;
  const col = cellsOfText(found.before);
  return {
    x: found.left + col * found.cell,
    y: found.top,
    width: cellsOfText(text) * found.cell,
    height: found.height,
  };
}

/**
 * "" when the committed glyph is drawn as the composing one was: its ink centre within a fifth of a CSS pixel and its
 * ink amount within 4%. Before #3341 the WebGL atlas drew a wide glyph at its cells' left edge where the DOM centres it,
 * and set its baseline by its own rounding instead of the page's line layout.
 */
export function inkMismatch(composing: Ink, committed: Ink): string {
  const problems: string[] = [];
  const dx = committed.x - composing.x;
  const dy = committed.y - composing.y;
  if (Math.abs(dx) > 0.2) problems.push(`ink centre x off by ${dx.toFixed(2)} px`);
  if (Math.abs(dy) > 0.2) problems.push(`ink centre y off by ${dy.toFixed(2)} px`);
  const size = committed.mass / composing.mass;
  if (Math.abs(size - 1) > 0.04) problems.push(`ink amount ${(size * 100).toFixed(1)}% of the composing glyph's`);
  return problems.join("; ");
}
