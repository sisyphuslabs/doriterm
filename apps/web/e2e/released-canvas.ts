import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Locator } from "@playwright/test";

const domDist = dirname(createRequire(import.meta.url).resolve("@wterm/dom"));

/** How long the installed @wterm/dom lets a terminal stay out of layout before it frees its canvases. */
export const { BITMAP_RELEASE_MS } = (await import(pathToFileURL(join(domDist, "renderer.js")).href)) as {
  BITMAP_RELEASE_MS: number;
};

/** Notes in the page how long after this call `canvas` is freed; call it just before its terminal is hidden. */
export async function watchRelease(canvas: Locator): Promise<void> {
  await canvas.evaluate((element: HTMLCanvasElement) => {
    const start = performance.now();
    const observer = new MutationObserver(() => {
      if (element.width !== 0) return;
      observer.disconnect();
      Reflect.set(element, "__releasedAfter", performance.now() - start);
    });
    observer.observe(element, { attributes: true, attributeFilter: ["width"] });
  });
}

/** The canvas watched by watchRelease is freed, and not before its terminal had been hidden for the release delay. */
export async function expectReleasedAfterDelay(canvas: Locator): Promise<void> {
  await expect(canvas).toHaveJSProperty("width", 0, { timeout: BITMAP_RELEASE_MS + 10_000 });
  const after = await canvas.evaluate((element) => Reflect.get(element, "__releasedAfter") as number | undefined);
  expect(after, "freed once the release delay ran out").toBeGreaterThanOrEqual(BITMAP_RELEASE_MS);
}
