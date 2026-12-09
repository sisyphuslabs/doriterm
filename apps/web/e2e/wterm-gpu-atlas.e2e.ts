import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";
import { expectReleasedAfterDelay, watchRelease } from "./released-canvas.ts";

const require = createRequire(import.meta.url);
const domEntry = require.resolve("@wterm/dom");
const modules = new Map([
  ["/dom", dirname(domEntry)],
  ["/ghostty", dirname(require.resolve("@wterm/ghostty"))],
  ["/core", dirname(createRequire(domEntry).resolve("@wterm/core"))],
]);

// Terminals of one font share a glyph atlas, which is cleared and filled again once their screens hold more distinct
// glyphs than it does: a grid drawn before that must not be drawn again from the slots it took then, which now hold
// other glyphs.
test.use({ serviceWorkers: "block", deviceScaleFactor: 2, viewport: { width: 2400, height: 1400 } });

/** Two 140x38 WebGL terminals side by side, each its own core, as window.__terms. */
async function openTerminals(page: Page): Promise<void> {
  await page.route("http://atlas.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<link rel="stylesheet" href="/style">
          <script type="importmap">{"imports":{"@wterm/core":"/core/index.js"}}</script>
          <div id="host" style="display:grid;grid-template-columns:repeat(2,max-content)"></div>`,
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
  await page.goto("http://atlas.test/");
  await page.evaluate(
    async ({ dom, ghostty }) => {
      const { WTerm }: typeof WTermModule = await import(dom);
      const { GhosttyCore }: typeof GhosttyModule = await import(ghostty);
      const terms = [];
      for (let i = 0; i < 2; i++) {
        const element = document.createElement("div");
        document.getElementById("host")?.appendChild(element);
        // oxlint-disable-next-line no-await-in-loop -- each terminal its own core, made one after another
        const core = await GhosttyCore.load({ wasmPath: "/wasm" });
        // oxlint-disable-next-line no-await-in-loop -- as above
        const term = await new WTerm(element, {
          core,
          renderer: "webgl",
          autoResize: false,
          cols: 140,
          rows: 38,
        }).init();
        terms.push(term);
      }
      Reflect.set(window, "__terms", terms);
    },
    { dom: "/dom/index.js", ghostty: "/ghostty/index.js" },
  );
}

interface Shown {
  readonly width: number;
  readonly pixels: string;
  readonly framed?: boolean;
}

test("a WebGL terminal shown again after another one filled their shared atlas draws its own glyphs", async ({
  page,
}) => {
  await openTerminals(page);
  await page.evaluate(() =>
    (Reflect.get(window, "__terms") as { write(text: string): void }[])[0]?.write(
      "\x1b[?25lthe first terminal's own line: abcdefghijklmnopqrstuvwxyz 0123456789\r\n",
    ),
  );
  const first = page.locator("#host > div").first();
  const canvas = first.locator("canvas.term-gpu-canvas");
  await expect(first.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  const frameOf = (): Promise<Shown> =>
    canvas.evaluate(async (element: HTMLCanvasElement) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { width: element.width, pixels: element.toDataURL() };
    });
  const before = await frameOf();
  expect(before.width).toBeGreaterThan(0);

  // The first terminal hidden, as a hidden tab's is; the second fills its screen with distinct wide glyphs, more
  // than the atlas holds, so the atlas is cleared and its slots taken by them.
  await watchRelease(canvas);
  await page.evaluate(() => {
    const [one, two] = Reflect.get(window, "__terms") as {
      element: HTMLElement;
      write(text: string): void;
      setRenderingPaused(paused: boolean): void;
    }[];
    if (one === undefined || two === undefined) return;
    one.element.style.display = "none";
    one.setRenderingPaused(true);
    let text = "";
    for (let row = 0; row < 38; row++) {
      for (let col = 0; col < 70; col++) text += String.fromCodePoint(0x4e00 + row * 70 + col);
      text += "\r\n";
    }
    two.write(text);
  });
  await expectReleasedAfterDelay(canvas);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  // Shown again with its rendering still paused (a zoom undone): what its canvas holds in the first frame that lays it
  // out, read before that frame's paint (as tab-switch-paint.e2e.ts reads), then once it renders again.
  await first.evaluate((element) => {
    const shown = element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || shown === null || element.getClientRects().length === 0) return;
      on = false;
      probe.remove();
      Reflect.set(window, "__firstShown", {
        width: shown.width,
        pixels: shown.width > 0 ? shown.toDataURL() : "",
        framed: element.querySelector(".term-grid")?.classList.contains("term-gpu-framed") ?? false,
      });
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    element.style.display = "";
  });
  const sampled = await page.waitForFunction(() => Reflect.get(window, "__firstShown") as Shown | undefined);
  const firstShown = (await sampled.jsonValue()) as Shown;
  // Either no frame yet (its rows show the text) or its own frame: never another terminal's glyphs in its cells.
  if (firstShown.width > 0) expect(firstShown.pixels === before.pixels, "the first frame shown is its own").toBe(true);
  // And with no frame, its rows are not the ones left out of the paint (terminal.css): the text shows from one of them.
  else expect(firstShown.framed, "rows clipped over an empty canvas").toBe(false);

  await page.evaluate(() =>
    (Reflect.get(window, "__terms") as { setRenderingPaused(paused: boolean): void }[])[0]?.setRenderingPaused(false),
  );
  await expect(canvas).not.toHaveJSProperty("width", 0);
  const after = await frameOf();
  expect(after.pixels === before.pixels, "its frame once it renders again").toBe(true);
});

/** 15 rows of 70 distinct wide glyphs from `from` on, cursor hidden: one such screen fits the atlas alone, two do not. */
const glyphScreen = (from: number): string => {
  let text = "\x1b[?25l";
  for (let row = 0; row < 15; row++) {
    for (let col = 0; col < 70; col++) text += String.fromCodePoint(from + row * 70 + col);
    text += "\r\n";
  }
  return text;
};

// A grid drawn again from its cached rows after another terminal refilled the atlas writes them again first (#3602); when
// they no longer fit beside that terminal's glyphs the frame goes to the DOM at once (#3604), and its rows, left out of
// the paint under a WebGL frame (terminal.css), paint again in that same frame.
test("a WebGL terminal whose rows no longer fit the refilled atlas paints them in the frame the DOM takes over", async ({
  page,
}) => {
  await openTerminals(page);
  const write = (index: number, text: string): Promise<void> =>
    page.evaluate(
      ({ at, output }) => (Reflect.get(window, "__terms") as { write(text: string): void }[])[at]?.write(output),
      { at: index, output: text },
    );
  const [first, second] = [page.locator("#host > div").first(), page.locator("#host > div").nth(1)];
  await write(0, glyphScreen(0x4e00));
  await expect(first.locator(".term-grid")).toHaveClass(/term-gpu-framed/);
  // The text synced too, so nothing of the first terminal's own is left to render.
  await expect(first.locator(".term-grid > .term-row:not(.term-scrollback-row)").first()).toContainText(
    String.fromCodePoint(0x4e00),
  );
  await write(1, glyphScreen(0x4e00 + 1050));
  await expect(second.locator(".term-grid")).toHaveClass(/term-gpu-framed/);

  // A host class change redraws the first terminal from its cached rows; read after that redraw, in the same task.
  const seen = await first.evaluate(
    (element: HTMLElement) =>
      new Promise<{ hidden: boolean; framed: boolean; clip: string }>((resolve) => {
        requestAnimationFrame(() => {
          element.classList.add("atlas-refilled");
          queueMicrotask(() => {
            const grid = element.querySelector(".term-grid");
            const cell = grid?.querySelector(".term-row:not(.term-scrollback-row) > span");
            resolve({
              hidden: element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas")?.hidden !== false,
              framed: grid?.classList.contains("term-gpu-framed") ?? false,
              clip: cell ? getComputedStyle(cell).clipPath : "",
            });
          });
        });
      }),
  );
  expect(seen.hidden, "the DOM took the frame").toBe(true);
  expect(seen.framed, "the grid is not framed while the DOM shows it").toBe(false);
  expect(seen.clip, "the row's cells paint").toBe("none");
});
