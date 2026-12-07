import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Locator } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

const require = createRequire(import.meta.url);
const domEntry = require.resolve("@wterm/dom");
const modules = new Map([
  ["/dom", dirname(domEntry)],
  ["/ghostty", dirname(require.resolve("@wterm/ghostty"))],
  ["/core", dirname(createRequire(domEntry).resolve("@wterm/core"))],
]);

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly pixels: string;
}

const frameOf = (canvas: Locator): Promise<Frame> =>
  canvas.evaluate((element: HTMLCanvasElement) => ({
    width: element.width,
    height: element.height,
    pixels: element.toDataURL(),
  }));

/**
 * Keeps the canvas's bitmap as it is in the first painted frame that lays its terminal out. Sampled in a
 * ResizeObserver callback, which runs after every animation-frame callback of the frame and before the paint (as
 * tab-switch-paint.e2e.ts does); installed once the tab is hidden, so it runs after the terminal's own observer.
 */
async function keepFirstShownFrame(terminal: Locator): Promise<void> {
  await terminal.evaluate((element) => {
    const canvas = element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || canvas === null || element.getClientRects().length === 0) return;
      on = false;
      probe.remove();
      Reflect.set(window, "__firstShown", { width: canvas.width, height: canvas.height, pixels: canvas.toDataURL() });
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test("a terminal in a hidden tab frees its WebGL canvas and paints its frame again in the first frame it is shown", async ({
  page,
}) => {
  await drawWithWebgl(page);
  await page.goto("/");
  const first = await openNewTerminal(page);
  const canvas = first.locator("canvas.term-gpu-canvas");
  await expect(first.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  await first.getByRole("textbox").focus();
  // The cursor hidden, so focus and blink leave the frame as it is.
  await page.keyboard.type(`clear; printf '\\e[?25lhidden-tab-%s\\n' one two three; sleep 600\r`);
  await expect(first.locator(".term-row").filter({ hasText: "hidden-tab-three" })).toHaveCount(1, { timeout: 15_000 });
  // The text follows the WebGL frame; two frames later that frame is on the canvas.
  const before = await canvas.evaluate(async (element: HTMLCanvasElement) => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return { width: element.width, height: element.height, pixels: element.toDataURL() };
  });
  expect(before.width).toBeGreaterThan(0);

  await openNewTerminal(page);
  await expect(first).toBeHidden();
  await expect(canvas).toHaveJSProperty("width", 0);
  await expect(canvas).toHaveJSProperty("height", 0);

  await keepFirstShownFrame(first);
  await page.getByRole("tablist", { name: "Tabs" }).getByRole("tab").first().click();
  await expect(first).toBeVisible();
  const shown = await page.waitForFunction(() => Reflect.get(window, "__firstShown") as Frame | undefined);
  const firstShown = (await shown.jsonValue()) as Frame;
  expect({ width: firstShown.width, height: firstShown.height }).toEqual({
    width: before.width,
    height: before.height,
  });
  expect(firstShown.pixels === before.pixels, "the first frame shown is the frame from before the switch").toBe(true);
  expect(await frameOf(canvas)).toEqual(before);

  await first.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});

// A pane shown again with nothing to render (a zoom undone: no output, no focus) draws no frame of its own before it
// paints, so the freed canvas is drawn back from the frame it showed, in the frame that lays it out.
test("a WebGL terminal shown again while its rendering is still paused paints its last frame before that paint", async ({
  page,
}) => {
  await page.route("http://hidden.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<link rel="stylesheet" href="/style">
          <script type="importmap">{"imports":{"@wterm/core":"/core/index.js"}}</script>
          <div id="terminal" style="width:600px"></div>`,
      });
    if (path === "/style") return route.fulfill({ path: require.resolve("@wterm/dom/css"), contentType: "text/css" });
    if (path === "/wasm")
      return route.fulfill({
        path: require.resolve("@doriface/ghostty-wasm/ghostty-vt.wasm"),
        contentType: "application/wasm",
      });
    const directory = modules.get(dirname(path));
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (directory && /^[\w.-]+\.js$/.test(file))
      return route.fulfill({ path: join(directory, file), contentType: "text/javascript" });
    return route.abort();
  });
  await page.goto("http://hidden.test/");
  const terminal = page.locator("#terminal");
  const canvas = terminal.locator("canvas.term-gpu-canvas");
  const before = await terminal.evaluate(
    async (element, { dom, ghostty }) => {
      if (!(element instanceof HTMLElement)) throw new Error("expected a terminal element");
      const { WTerm }: typeof WTermModule = await import(dom);
      const { GhosttyCore }: typeof GhosttyModule = await import(ghostty);
      const core = await GhosttyCore.load({ wasmPath: "/wasm" });
      const term = await new WTerm(element, { core, renderer: "webgl", autoResize: false, cols: 40, rows: 6 }).init();
      Reflect.set(window, "__term", term);
      term.write("\x1b[?25lshown again\r\nwith no render");
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const gpu = element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
      if (gpu === null) throw new Error("no WebGL canvas");
      return { width: gpu.width, height: gpu.height, pixels: gpu.toDataURL() };
    },
    { dom: "/dom/index.js", ghostty: "/ghostty/index.js" },
  );
  expect(before.width).toBeGreaterThan(0);

  await terminal.evaluate((element: HTMLElement) => {
    element.style.display = "none";
    Reflect.get(window, "__term").setRenderingPaused(true);
  });
  await expect(canvas).toHaveJSProperty("width", 0);

  // Sampled before the paint that shows it again; the terminal's own observer, made when it was hidden, runs first.
  const shown = await terminal.evaluate(
    (element: HTMLElement) =>
      new Promise<Frame>((resolve) => {
        const gpu = element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
        const sampler = new ResizeObserver(() => {
          if (gpu === null || element.getClientRects().length === 0) return;
          sampler.disconnect();
          resolve({ width: gpu.width, height: gpu.height, pixels: gpu.toDataURL() });
        });
        sampler.observe(element);
        element.style.display = "";
      }),
  );
  expect({ width: shown.width, height: shown.height }).toEqual({ width: before.width, height: before.height });
  expect(shown.pixels === before.pixels, "the frame shown is the frame from before it was hidden").toBe(true);
});
