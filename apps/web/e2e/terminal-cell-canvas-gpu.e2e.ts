import { expect, openNewTerminal, test } from "./fixtures.ts";
import { installFirstFrame } from "./first-frame.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

declare global {
  interface Window {
    firstDomFrame?: DomFrame;
  }
}

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

interface DomFrame {
  readonly width: number;
  readonly height: number;
  readonly pixel: readonly number[];
}

test("the live rows' colors have no canvas under a WebGL frame, and are on it in the first frame the DOM shows", async ({
  page,
}) => {
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  const cells = terminal.locator("canvas.term-cell-canvas");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`clear; seq 1 200; printf '\\e[48;2;200;30;30mREDBG\\e[0m\\n'; sleep 600\r`);
  await expect(terminal.locator(".term-row").filter({ hasText: "REDBG" })).toHaveCount(1, { timeout: 15_000 });
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await expect(cells).toHaveJSProperty("width", 0);
  await expect(cells).toHaveJSProperty("height", 0);

  // The first frame without the WebGL frame, sampled before its paint: the color canvas at the red cell.
  await installFirstFrame(page);
  await terminal.evaluate((root) => {
    const gpuGrid = root.querySelector(".term-grid");
    const canvas = root.querySelector<HTMLCanvasElement>("canvas.term-cell-canvas");
    if (gpuGrid === null || canvas === null) throw new Error("the terminal has no grid or color canvas");
    window.sampleFirstFrame(
      () => !gpuGrid.classList.contains("term-gpu-active"),
      () => {
        const row = [...root.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")].find((each) =>
          each.textContent?.startsWith("REDBG"),
        );
        const cell = Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
        let pixel: number[] = [];
        if (row !== undefined && canvas.width !== 0) {
          const x = Math.floor(cell * 2.5);
          const y = Math.floor(row.offsetTop - Number.parseFloat(canvas.style.top) + row.offsetHeight / 2);
          pixel = [...(canvas.getContext("2d")?.getImageData(x, y, 1, 1).data ?? [])].slice(0, 3);
        }
        window.firstDomFrame = { width: canvas.width, height: canvas.height, pixel };
      },
    );
  });
  await terminal.hover();
  // A wheel into the history hands the frame to the DOM.
  await page.mouse.wheel(0, -60);
  const sampled = await page.waitForFunction(() => window.firstDomFrame);
  const first = await sampled.jsonValue();
  if (first === undefined) throw new Error("missing first frame sample");
  expect(first.width).toBeGreaterThan(0);
  expect(first.height).toBeGreaterThan(0);
  expect(first.pixel).toEqual([200, 30, 30]);

  // A key goes back to the end, and its echo is drawn with WebGL again.
  await page.keyboard.press("x");
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await expect(cells).toHaveJSProperty("width", 0);

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});
