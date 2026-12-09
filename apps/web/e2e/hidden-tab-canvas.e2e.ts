import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";
import { expectReleasedAfterDelay, watchRelease } from "./released-canvas.ts";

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

  await watchRelease(canvas);
  await openNewTerminal(page);
  await expect(first).toBeHidden();
  await expectReleasedAfterDelay(canvas);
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

interface Placed {
  readonly canvas: { readonly left: number; readonly top: number };
  readonly row: { readonly left: number; readonly top: number };
  readonly ink: number;
}

/**
 * Where each visible terminal's WebGL canvas sits against its first live row, and how much glyph ink it holds, read in a
 * ResizeObserver callback after the frame's animation callbacks and before its paint (as tab-switch-paint.e2e.ts reads).
 * The first frame in which every terminal is laid out is kept.
 */
async function samplePlacement(page: Page, terminals: readonly Locator[]): Promise<void> {
  const handles = await Promise.all(terminals.map((terminal) => terminal.elementHandle()));
  await page.evaluate((elements) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || elements.some((element) => element === null || element.getClientRects().length === 0)) return;
      on = false;
      probe.remove();
      Reflect.set(
        window,
        "__placed",
        elements.map((element) => {
          const canvas = element?.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
          const row = element?.querySelector<HTMLElement>(".term-grid > .term-row:not(.term-scrollback-row)");
          if (canvas == null || row == null) return null;
          let ink = 0;
          if (canvas.width > 0) {
            const { data } = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
            for (let at = 0; at < data.length; at += 4)
              if ((data[at] ?? 0) + (data[at + 1] ?? 0) + (data[at + 2] ?? 0) > 450) ink += 1;
          }
          const box = canvas.getBoundingClientRect();
          const live = row.getBoundingClientRect();
          return { canvas: { left: box.left, top: box.top }, row: { left: live.left, top: live.top }, ink };
        }),
      );
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, handles);
}

async function expectPlaced(page: Page, count: number): Promise<void> {
  const sampled = await page.waitForFunction(() => Reflect.get(window, "__placed") as (Placed | null)[] | undefined);
  const placed = (await sampled.jsonValue()) as (Placed | null)[];
  await page.evaluate(() => Reflect.deleteProperty(window, "__placed"));
  expect(placed).toHaveLength(count);
  for (const [index, each] of placed.entries()) {
    expect(each, `terminal ${index} has a WebGL canvas and a live row`).not.toBeNull();
    if (each === null) continue;
    expect(
      Math.abs(each.canvas.top - each.row.top),
      `terminal ${index}: canvas top against its first live row`,
    ).toBeLessThan(1);
    expect(Math.abs(each.canvas.left - each.row.left), `terminal ${index}: canvas left`).toBeLessThan(1);
    expect(each.ink, `terminal ${index}: glyph ink in its canvas`).toBeGreaterThan(0);
  }
}

test.describe("four panes with long histories at a pixel ratio of 2", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 2400, height: 1400 } });

  test("each WebGL frame sits over its live rows, after the output settles and after a tab round trip", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await drawWithWebgl(page);
    await page.goto("/");
    const first = await openNewTerminal(page);
    const focused = page.locator('[data-focused="true"] [data-terminal]');
    const panes: Locator[] = [first];
    const split = async (from: Locator, side: "right" | "down"): Promise<Locator> => {
      const source = (await from.getAttribute("data-terminal")) ?? "";
      // The shell's own split buttons split the pane in focus.
      await from.getByRole("textbox").focus();
      await expect(focused).toHaveAttribute("data-terminal", source);
      await page
        .getByRole("button", { name: side === "right" ? "Split right" : "Split down" })
        .and(page.locator(":not(section *)"))
        .click();
      // The new pane takes focus from the pane it was split from.
      await expect(focused).not.toHaveAttribute("data-terminal", source);
      const address = await focused.getAttribute("data-terminal");
      return page.locator(`[data-terminal="${address}"]`);
    };
    panes.push(await split(first, "right"));
    panes.push(await split(first, "down"));
    panes.push(await split(panes[1] as Locator, "down"));
    // Two thousand lines above each screen, so the live rows sit tens of thousands of pixels down the scroll area.
    for (const [index, pane] of panes.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one pane's keyboard at a time
      await pane.getByRole("textbox").focus();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.keyboard.insertText(`clear; seq 1 2000; printf '\\e[?25lplaced-${index}\\n'; sleep 600`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.keyboard.press("Enter");
    }
    for (const [index, pane] of panes.entries())
      // oxlint-disable-next-line no-await-in-loop -- each pane's output in turn
      await expect(pane.locator(".term-row").filter({ hasText: `placed-${index}` })).toHaveCount(1, {
        timeout: 30_000,
      });
    for (const pane of panes)
      // oxlint-disable-next-line no-await-in-loop -- each pane in turn
      await expect(pane.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);

    await samplePlacement(page, panes);
    await expectPlaced(page, panes.length);

    for (const pane of panes)
      // oxlint-disable-next-line no-await-in-loop -- each pane in turn
      await watchRelease(pane.locator("canvas.term-gpu-canvas"));
    await openNewTerminal(page);
    await expect(first).toBeHidden();
    for (const pane of panes)
      // oxlint-disable-next-line no-await-in-loop -- each pane in turn
      await expectReleasedAfterDelay(pane.locator("canvas.term-gpu-canvas"));
    await samplePlacement(page, panes);
    await page.getByRole("tablist", { name: "Tabs" }).getByRole("tab").first().click();
    await expectPlaced(page, panes.length);

    for (const pane of panes) {
      // oxlint-disable-next-line no-await-in-loop -- each pane's program in turn
      await pane.getByRole("textbox").focus();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.keyboard.press("Control+C");
    }
  });
});

/** A bare page with one WebGL terminal that has drawn a frame of two lines; returns that frame. */
async function openBareTerminal(page: Page): Promise<Frame> {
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
  const before = await page.locator("#terminal").evaluate(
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
  return before;
}

// A pane shown again with nothing to render (a zoom undone: no output, no focus) draws no frame of its own before it
// paints, so the freed canvas is drawn back from the frame it showed, in the frame that lays it out.
test("a WebGL terminal shown again while its rendering is still paused paints its last frame before that paint", async ({
  page,
}) => {
  const before = await openBareTerminal(page);
  const terminal = page.locator("#terminal");
  const canvas = terminal.locator("canvas.term-gpu-canvas");

  await watchRelease(canvas);
  await terminal.evaluate((element: HTMLElement) => {
    element.style.display = "none";
    Reflect.get(window, "__term").setRenderingPaused(true);
  });
  await expectReleasedAfterDelay(canvas);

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

// A document gone hidden (the window minimised or occluded) shows no tab again soon: a terminal still waiting out its
// release delay frees its canvas at once rather than when the delay runs out.
test("a hidden WebGL terminal frees its canvas at once when the document goes hidden", async ({ page }) => {
  await openBareTerminal(page);
  const widths = await page.locator("#terminal").evaluate((element: HTMLElement) => {
    const gpu = element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
    if (gpu === null) throw new Error("no WebGL canvas");
    element.style.display = "none";
    Reflect.get(window, "__term").setRenderingPaused(true);
    const waiting = gpu.width;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
    return { waiting, hidden: gpu.width };
  });
  expect(widths.waiting, "kept while the release delay runs").toBeGreaterThan(0);
  expect(widths.hidden, "freed when the document goes hidden").toBe(0);
});

// A frame the GPU path declines (the view scrolled into the history) shows the DOM text with the canvas hidden. A
// terminal that flips between the two keeps the canvas; one left on DOM frames frees it after the release delay.
test("a WebGL terminal scrolled into its history and back keeps its canvas, and frees it only once it stays there", async ({
  page,
}) => {
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  const canvas = terminal.locator("canvas.term-gpu-canvas");
  const liveCell = grid.locator("> .term-row:not(.term-scrollback-row) > span").first();
  const liveRow = grid.locator(".term-row").filter({ hasText: "the live row" });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.insertText(`clear; seq 1 300; printf '\\e[?25lthe live row\\n'; sleep 600`);
  await page.keyboard.press("Enter");
  await expect(liveRow).toHaveCount(1, { timeout: 15_000 });
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await expect(liveCell).toHaveCSS("clip-path", "inset(50%)");
  await canvas.evaluate((element: HTMLCanvasElement) => {
    const freed: number[] = [];
    Reflect.set(window, "__freed", freed);
    new MutationObserver(() => {
      if (element.width === 0) freed.push(performance.now());
    }).observe(element, { attributes: true, attributeFilter: ["width"] });
  });
  // The grid's own box spans the whole history; the wheel goes over the live row, which is on screen.
  const box = await liveRow.boundingBox();
  if (box === null) throw new Error("the terminal is not laid out");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  await page.mouse.wheel(0, -600);
  await expect(grid).not.toHaveClass(/\bterm-gpu-active\b/);
  // A key takes the view back to the end, and its echo is the output that draws a WebGL frame there.
  await page.keyboard.press("x");
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  // Back on a WebGL frame, its rows paint nothing under it again.
  await expect(liveCell).toHaveCSS("clip-path", "inset(50%)");
  expect(await page.evaluate(() => (Reflect.get(window, "__freed") as number[]).length), "freed by the flip").toBe(0);

  await watchRelease(canvas);
  await page.mouse.wheel(0, -600);
  await expect(grid).not.toHaveClass(/\bterm-gpu-active\b/);
  await expectReleasedAfterDelay(canvas);

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});
