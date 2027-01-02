import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startShell } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { specPdf } from "./viewer-files.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const PAGES = 4;

/**
 * Counts what a PDF viewer draws, as events rather than timings: each raster is a write of a PDF page canvas's `width` (a
 * terminal's canvases are not counted), except the 0 with which a page far from the view gives its raster up (#5278);
 * each blank page a page that turns `aria-busy`, each frame one animation frame callback.
 */
const COUNT_DRAWS = `{
  const counts = { rasters: 0, blanks: 0, frames: 0 };
  window.__draws = counts;
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof HTMLCanvasElement && record.target.closest("[data-page]") !== null && record.attributeName === "width" && record.target.width > 0)
        counts.rasters += 1;
      if (record.attributeName === "aria-busy" && record.target.getAttribute("aria-busy") === "true") counts.blanks += 1;
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["width", "aria-busy"] });
  const tick = () => { counts.frames += 1; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}`;

interface Draws {
  readonly rasters: number;
  readonly blanks: number;
  readonly frames: number;
}

let shell: string | null = null;
test.afterEach(() => {
  if (shell !== null) hcOn("host", ["kill", shell]);
  shell = null;
});

test("a divider drag beside a PDF keeps its pages drawn and rasters each page once, when it ends (#3395)", async ({
  page,
}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pane-resize-")));
  writeFileSync(join(dir, "spec.pdf"), specPdf(PAGES));
  shell = startShell("host", "resize-viewer");
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "/tmp",
        id: "spc-resize",
        name: "",
        tabs: [
          {
            id: "tb-r",
            name: "resize",
            root: {
              children: [
                { content: { terminal: shell }, id: "p-t", type: "block" },
                { content: { mod: "doriterm.pdf", props: { path: join(dir, "spec.pdf") } }, id: "p-p", type: "block" },
              ],
              id: "tb-r",
              type: "row",
            },
          },
        ],
      },
    ],
  });
  await page.addInitScript(COUNT_DRAWS);
  await page.goto("/");
  const viewer = page.getByRole("region", { name: "spec.pdf viewer" });
  const sheets = viewer.locator("[data-page]");
  await expect(sheets).toHaveCount(PAGES, { timeout: 15_000 });
  // Only pages near the view are drawn (#5278).
  const shown = sheets.locator("canvas:not(.invisible)");
  await expect(sheets.first().locator("canvas:not(.invisible)")).toHaveCount(1, { timeout: 15_000 });
  await expect(viewer.locator('[data-page][aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  const draws = (): Promise<Draws> =>
    page.evaluate(() => {
      const counts: unknown = Reflect.get(window, "__draws");
      const read = (key: string): number => Number(Reflect.get(Object(counts), key) ?? 0);
      return { rasters: read("rasters"), blanks: read("blanks"), frames: read("frames") };
    });
  const drawn = await draws();
  const width = (await sheets.first().boundingBox())?.width ?? 0;

  const divider = page.locator('[role="separator"][data-container="tb-r"]');
  const line = await divider.boundingBox();
  if (line === null) throw new Error("no divider");
  const [x, y] = [line.x + line.width / 2, line.y + line.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Each move lands in a frame of its own, as a person's drag does.
  await [-40, -80, -120, -160, -200, -240].reduce<Promise<void>>(async (before, dx) => {
    await before;
    await page.mouse.move(x + dx, y);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }, Promise.resolve());
  const during = await draws();
  // The pages follow the pane's width as it changes, on the raster they already had.
  expect((await sheets.first().boundingBox())?.width ?? 0).toBeGreaterThan(width + 100);
  expect(during.frames - drawn.frames).toBeGreaterThanOrEqual(6);
  expect(during.rasters - drawn.rasters).toBe(0);
  expect(during.blanks - drawn.blanks).toBe(0);

  await page.mouse.up();
  // Let go, every page that is drawn is drawn again once at its final width, and none blanks while it is.
  await expect
    .poll(async () => (await draws()).rasters - drawn.rasters - (await shown.count()), { timeout: 15_000 })
    .toBe(0);
  expect(await shown.count()).toBeGreaterThan(0);
  await expect(viewer.locator('[data-page][aria-busy="true"]')).toHaveCount(0);
  const settled = await draws();
  expect(settled.blanks - drawn.blanks).toBe(0);
});
