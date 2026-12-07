import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";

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

interface Shown {
  readonly width: number;
  readonly pixels: string;
}

test("a WebGL terminal shown again after another one filled their shared atlas draws its own glyphs", async ({
  page,
}) => {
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
      terms[0]?.write("\x1b[?25lthe first terminal's own line: abcdefghijklmnopqrstuvwxyz 0123456789\r\n");
    },
    { dom: "/dom/index.js", ghostty: "/ghostty/index.js" },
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
  await expect(canvas).toHaveJSProperty("width", 0);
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
      Reflect.set(window, "__firstShown", { width: shown.width, pixels: shown.width > 0 ? shown.toDataURL() : "" });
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

  await page.evaluate(() =>
    (Reflect.get(window, "__terms") as { setRenderingPaused(paused: boolean): void }[])[0]?.setRenderingPaused(false),
  );
  await expect(canvas).not.toHaveJSProperty("width", 0);
  const after = await frameOf();
  expect(after.pixels === before.pixels, "its frame once it renders again").toBe(true);
});
