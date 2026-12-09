import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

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

  // The first frame without the WebGL frame, sampled in a ResizeObserver callback after the frame's animation callbacks
  // and before its paint (as tab-switch-paint.e2e.ts does): the color canvas at the red cell.
  await terminal.evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    const gpuGrid = root.querySelector(".term-grid");
    const canvas = root.querySelector<HTMLCanvasElement>("canvas.term-cell-canvas");
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || gpuGrid === null || canvas === null || gpuGrid.classList.contains("term-gpu-active")) return;
      on = false;
      probe.remove();
      const row = [...root.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")].find((each) =>
        each.textContent?.startsWith("REDBG"),
      );
      const cell = Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
      const sample =
        row === undefined || canvas.width === 0
          ? []
          : [
              ...(canvas
                .getContext("2d")
                ?.getImageData(
                  Math.floor(cell * 2.5),
                  Math.floor(row.offsetTop - Number.parseFloat(canvas.style.top) + row.offsetHeight / 2),
                  1,
                  1,
                ).data ?? []),
            ];
      Reflect.set(window, "__domFrame", { width: canvas.width, height: canvas.height, pixel: sample.slice(0, 3) });
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal is not laid out");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // A wheel into the history hands the frame to the DOM.
  await page.mouse.wheel(0, -60);
  const sampled = await page.waitForFunction(() => Reflect.get(window, "__domFrame") as DomFrame | undefined);
  const first = (await sampled.jsonValue()) as DomFrame;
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
