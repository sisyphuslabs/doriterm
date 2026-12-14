import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

test.use({ serviceWorkers: "block" });

// A lost WebGL context (display sleep, a GPU switch) empties the terminals' shared glyph atlas texture. The terminal must
// show its text through the DOM while the context is lost and draw the same glyphs with WebGL again once the browser
// restores it, never a frame whose cells sample an atlas that is gone (#3619).

/** Keeps the page's WebGL2 contexts so the spec can lose and restore the shared one; registered before drawWithWebgl. */
async function keepWebglContexts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const kept: WebGL2RenderingContext[] = [];
    Object.defineProperty(window, "webglContexts", { value: kept });
    const own = OffscreenCanvas.prototype.getContext;
    Object.defineProperty(OffscreenCanvas.prototype, "getContext", {
      configurable: true,
      writable: true,
      value(this: OffscreenCanvas, kind: "webgl2", options?: WebGLContextAttributes) {
        const context = own.call(this, kind, options);
        if (context instanceof WebGL2RenderingContext) kept.push(context);
        return context;
      },
    });
  });
}

async function setContextLost(page: Page, lost: boolean): Promise<void> {
  await page.evaluate(async (lose) => {
    const contexts = (window as unknown as { webglContexts: WebGL2RenderingContext[] }).webglContexts;
    const gl = contexts.at(-1);
    if (!gl) throw new Error("the page made no WebGL2 context");
    // The extension object restores only the context it was taken from, so the first one taken is kept on the context.
    const holder = gl as WebGL2RenderingContext & { loser?: WEBGL_lose_context | null };
    holder.loser ??= gl.getExtension("WEBGL_lose_context");
    if (!holder.loser) throw new Error("WEBGL_lose_context is not available");
    const canvas = gl.canvas as OffscreenCanvas;
    const changed = new Promise((resolve) => {
      canvas.addEventListener(lose ? "webglcontextlost" : "webglcontextrestored", resolve, { once: true });
    });
    if (lose) holder.loser.loseContext();
    else holder.loser.restoreContext();
    await changed;
  }, lost);
}

const SCREEN =
  "clear; printf 'ascii ok \\342\\224\\202 \\355\\225\\234\\352\\270\\200 \\342\\224\\200\\342\\224\\274\\342\\224\\200 %s\\n' 1 2 3\r";

/**
 * The WebGL frame's first three rows, where SCREEN draws its table, as a digest of the canvas's own pixels (no page
 * overlay, no cursor row); "" while no WebGL frame shows.
 */
async function tableRows(terminal: Locator): Promise<string> {
  return terminal.evaluate((element) => {
    const canvas = element.querySelector<HTMLCanvasElement>(".term-gpu-canvas");
    const rows = element.querySelectorAll(".term-row:not(.term-scrollback-row)").length;
    const context = canvas?.getContext("2d");
    if (!canvas || canvas.hidden || !context || rows === 0 || canvas.width === 0) return "";
    const { data } = context.getImageData(0, 0, canvas.width, Math.round((canvas.height / rows) * 3));
    let hash = 0x811c9dc5;
    for (const byte of data) hash = Math.imul(hash ^ byte, 0x01000193);
    return `${canvas.width}x${canvas.height}:${(hash >>> 0).toString(16)}`;
  });
}

/** The table's digest once the frame has settled: two reads in a row agree. */
async function settledTableRows(terminal: Locator): Promise<string> {
  let last = "";
  await expect
    .poll(async () => {
      const now = await tableRows(terminal);
      const settled = now !== "" && now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return last;
}

test("a lost WebGL context shows DOM text, and the restored one draws the same glyphs with WebGL again", async ({
  page,
}) => {
  await keepWebglContexts(page);
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  await terminal.getByRole("textbox").focus();

  await page.keyboard.type(SCREEN);
  await expect(terminal).toContainText("─┼─ 3");
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  const before = await settledTableRows(terminal);

  await setContextLost(page, true);
  await page.keyboard.type(SCREEN);
  await expect(grid).not.toHaveClass(/\bterm-gpu-active\b/);
  await expect(terminal.locator(".term-gpu-canvas")).toHaveCount(0);
  await expect(terminal).toContainText("한글 ─┼─ 3");

  await setContextLost(page, false);
  await page.keyboard.type(SCREEN);
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await expect(terminal.locator(".term-gpu-canvas")).toBeVisible();
  await expect.poll(() => tableRows(terminal)).toBe(before);
});
