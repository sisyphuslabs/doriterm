import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type FirstFrame, installFirstFrame } from "./first-frame.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const ROW = "copy-42-selected end https://example.com/rows";
const SELECTED = "copy-42-selected ";
/** The selection as Copy leaves it with clipboard-trim-trailing-spaces on (the default). */
const TRIMMED = "copy-42-selected";

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
// The shell echoes ROW inside the command before clear replaces its spans. Wait for the whole printed line.
const liveRow = (terminal: Locator) =>
  terminal.locator(".term-grid > .term-row:not(.term-scrollback-row)").filter({ hasText: ROW });

/** Where `text` is drawn in the row, from the row's own text: the rows keep their boxes under the WebGL frame. */
async function textBounds(terminal: Locator, text: string) {
  return liveRow(terminal).evaluate((line, wanted) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const box = range.getBoundingClientRect();
      return { left: box.left + 1, right: box.right - 1, y: box.top + box.height / 2 };
    }
    throw new Error(`the row has no ${wanted}`);
  }, text);
}

test("the live rows paint nothing under a WebGL frame, and still select, copy, link and read out", async ({ page }) => {
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.insertText(`clear; seq 1 300; printf '\\e[38;2;255;220;0m${ROW}\\e[0m\\n'; sleep 600`);
  await page.keyboard.press("Enter");
  await expect(liveRow(terminal)).toHaveText(ROW);
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);

  // Its cells clipped and its own box bare, so it paints nothing; its text is still the row's, for assistive technology too.
  await expect(liveRow(terminal).locator("> span").first()).toHaveCSS("clip-path", "inset(50%)");
  await expect(liveRow(terminal)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(await terminal.ariaSnapshot()).toContain(ROW);
  // The WebGL frame draws the line: yellow ink where the row is. The renderer marks the grid term-gpu-active as it
  // queues a frame, and copies the frame into the terminal's canvas later in the turn (#3688): wait for the copy.
  const ink = () =>
    liveRow(terminal).evaluate((line: HTMLElement) => {
      const canvas = line.parentElement?.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
      const first = line.parentElement?.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
      const context = canvas?.getContext("2d");
      if (canvas == null || first == null || context == null) return 0;
      const top = Math.round((line.offsetTop - first.offsetTop) * devicePixelRatio);
      const height = Math.round(line.offsetHeight * devicePixelRatio);
      const { data } = context.getImageData(0, top, canvas.width, height);
      let yellow = 0;
      for (let at = 0; at < data.length; at += 4)
        if ((data[at] ?? 0) > 180 && (data[at + 1] ?? 0) > 150 && (data[at + 2] ?? 255) < 90) yellow += 1;
      return yellow;
    });
  await expect.poll(ink).toBeGreaterThan(50);

  const drag = await textBounds(terminal, SELECTED);
  await page.mouse.move(drag.left, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.right, drag.y, { steps: 8 });
  await page.mouse.up();
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe(TRIMMED);

  // A double click selects the word under it, as wterm picks a word.
  const word = await textBounds(terminal, "end");
  await page.mouse.dblclick(word.left + 2, word.y);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("end");

  const link = await textBounds(terminal, "https://example.com/rows");
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.move(link.left + 10, link.y);
  await expect(terminal).toHaveClass(/\bterm-link-hover\b/);
  await page.keyboard.up("ControlOrMeta");

  // The first frame the DOM shows, sampled before its paint: the rows paint again.
  await installFirstFrame(page);
  await terminal.evaluate((root) => {
    const shown = root.querySelector(".term-grid");
    if (shown === null || root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span") === null)
      throw new Error("the terminal has no live row");
    (Reflect.get(window, "__firstFrame") as FirstFrame)(
      () => !shown.classList.contains("term-gpu-active"),
      () => {
        const row = root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span");
        Reflect.set(window, "__rowClip", row === null ? null : getComputedStyle(row).clipPath);
      },
    );
  });
  await page.mouse.move(drag.left, drag.y);
  // A wheel into the history hands the frame to the DOM.
  await page.mouse.wheel(0, -60);
  const clip = await page.waitForFunction(() => Reflect.get(window, "__rowClip") as string | undefined);
  expect(await clip.jsonValue()).toBe("none");

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});

test("a WebGL context lost while the terminal idles gives the rows back in the next frame", async ({ page }) => {
  await page.addInitScript(() => {
    const own = OffscreenCanvas.prototype.getContext;
    const made: WebGL2RenderingContext[] = [];
    Reflect.set(window, "__webgl", made);
    OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, kind: string, options?: unknown) {
      const context = Reflect.apply(own, this, [kind, options]) as unknown;
      if (kind === "webgl2" && context instanceof WebGL2RenderingContext) made.push(context);
      return context;
    } as typeof own;
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.insertText(`clear; printf '${ROW}\\n'; sleep 600`);
  await page.keyboard.press("Enter");
  await expect(liveRow(terminal)).toHaveText(ROW);
  await expect(liveRow(terminal).locator("> span").first()).toHaveCSS("clip-path", "inset(50%)");

  // No key and no output from here: the loss alone must hand the frame to the rows, sampled in the first frame after it
  // before its paint (as tab-switch-paint.e2e.ts samples).
  await terminal.evaluate((root) => {
    const grid = root.querySelector(".term-grid");
    if (grid === null || root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span") === null)
      throw new Error("the terminal has no live row");
    for (const context of Reflect.get(window, "__webgl") as WebGL2RenderingContext[]) {
      const canvas = context.canvas as OffscreenCanvas;
      canvas.addEventListener("webglcontextlost", () => {
        const probe = document.createElement("div");
        probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;width:1px;pointer-events:none";
        document.body.appendChild(probe);
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          probe.remove();
          const row = root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span");
          Reflect.set(window, "__afterLoss", {
            clip: row === null ? null : getComputedStyle(row).clipPath,
            gpu: grid.classList.contains("term-gpu-active"),
          });
        });
        requestAnimationFrame(() => {
          observer.observe(probe);
          probe.style.width = "2px";
        });
      });
      context.getExtension("WEBGL_lose_context")?.loseContext();
    }
  });
  const sampled = await page.waitForFunction(() => Reflect.get(window, "__afterLoss") as object | undefined);
  expect(await sampled.jsonValue()).toEqual({ clip: "none", gpu: false });

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});
