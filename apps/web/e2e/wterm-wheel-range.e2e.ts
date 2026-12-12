import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";

const require = createRequire(import.meta.url);
const domEntry = require.resolve("@wterm/dom");
const css = require.resolve("@wterm/dom/css");
const wasm = require.resolve("@doriface/ghostty-wasm/ghostty-vt.wasm");
const modules = new Map([
  ["/dom", dirname(domEntry)],
  ["/ghostty", dirname(require.resolve("@wterm/ghostty"))],
  ["/core", dirname(createRequire(domEntry).resolve("@wterm/core"))],
]);
const rows = (count: number) => Array.from({ length: count }, (_, index) => `${index + 1}\r\n`).join("");

test.use({ serviceWorkers: "block", deviceScaleFactor: 1 });

test("the first wheel during GPU output scrolls relative to the current end of history", async ({ page }) => {
  await page.route("http://wheel.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<link rel="stylesheet" href="/style">
          <script type="importmap">{"imports":{"@wterm/core":"/core/index.js"}}</script>
          <div id="terminal" style="width:600px"></div>`,
      });
    if (path === "/style") return route.fulfill({ path: css, contentType: "text/css" });
    if (path === "/wasm") return route.fulfill({ path: wasm, contentType: "application/wasm" });
    const directory = modules.get(dirname(path));
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (directory && /^[\w.-]+\.js$/.test(file))
      return route.fulfill({ path: join(directory, file), contentType: "text/javascript" });
    return route.abort();
  });
  await page.goto("http://wheel.test/");
  const terminal = page.locator("#terminal");
  await terminal.evaluate(
    async (element, { initial, burst, dom, ghostty }) => {
      if (!(element instanceof HTMLElement)) throw new Error("expected a terminal element");
      const { WTerm }: typeof WTermModule = await import(dom);
      const { GhosttyCore }: typeof GhosttyModule = await import(ghostty);
      const core = await GhosttyCore.load({ wasmPath: "/wasm" });
      const term = await new WTerm(element, { core, renderer: "webgl", autoResize: false, cols: 60, rows: 12 }).init();
      term.write(initial);
      element.addEventListener(
        "burst",
        async () => {
          term.write("\x1b[3J\x1b[2J\x1b[H");
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          term.write(burst);
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          element.setAttribute("data-burst", "ready");
        },
        { once: true },
      );
    },
    { initial: rows(100), burst: rows(1000), dom: "/dom/index.js", ghostty: "/ghostty/index.js" },
  );
  await expect(terminal.locator(".term-gpu-canvas")).toBeVisible();
  await expect(terminal.locator(".term-scrollback-row").first()).toBeAttached();
  await page.mouse.move(60, 60);
  // Clock starts here: advance the burst's render frames, but not the later idle text sync.
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1000));
  await terminal.evaluate((element) => element.dispatchEvent(new Event("burst")));
  await page.clock.runFor(80);
  await expect(terminal).toHaveAttribute("data-burst", "ready");

  await terminal.evaluate((element) => {
    element.addEventListener("scroll", () => {
      if (element.scrollHeight - element.clientHeight > element.scrollTop)
        element.setAttribute("data-wheel-scrolled", "true");
    });
  });
  await page.mouse.wheel(0, -75);
  await expect(terminal).toHaveAttribute("data-wheel-scrolled", "true");
  await page.clock.runFor(80);
  await expect(terminal.locator(".term-gpu-canvas")).toBeHidden();
  await expect
    .poll(() => terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
    .toBe(75);
});
