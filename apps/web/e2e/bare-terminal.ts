import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";

const require = createRequire(import.meta.url);
const domEntry = require.resolve("@wterm/dom");
const modules = new Map([
  ["/dom", dirname(domEntry)],
  ["/ghostty", dirname(require.resolve("@wterm/ghostty"))],
  ["/core", dirname(createRequire(domEntry).resolve("@wterm/core"))],
]);

/** A canvas's bitmap. */
export interface Frame {
  readonly width: number;
  readonly height: number;
  readonly pixels: string;
}

/** A bare page with one WebGL terminal of six rows, `__term`, that has drawn a frame of two lines; returns that frame. */
export async function openBareTerminal(page: Page): Promise<Frame> {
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
    async (element: HTMLElement, { dom, ghostty }) => {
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
