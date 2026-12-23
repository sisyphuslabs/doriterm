import { runAddress } from "./run-address.ts";
import type { CDPSession } from "@playwright/test";
import { gridTree } from "../bench/render-stats.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayout, seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

// #3682: the render bench's page (1920x1080, its 50-pane grid), every pane with scrollback so its scrollbar shows.
test.use({ serviceWorkers: "block", viewport: { width: 1920, height: 1080 } });

const PANES = 50;
/** How far the area composited past the terminals' scroll layers may be from the bars' own area (#3682's bound). */
const SLACK_PX = 200_000;

interface Layer {
  readonly backendNodeId?: number;
  readonly width: number;
  readonly height: number;
  readonly drawsContent: boolean;
  readonly invisible?: boolean;
}

const started: string[] = [];
test.afterEach(() => {
  clearLayout();
  for (const address of started.splice(0)) hcOn("host", ["kill", address]);
});

/**
 * The drawn area of every composited layer that is neither the document's nor a terminal scroller's own: what the page
 * composites over the terminals. Read from Chromium's layer tree (CDP LayerTree), as #3682 measured it.
 */
async function layerAreaPastScrollers(cdp: CDPSession): Promise<number> {
  const tree = new Promise<readonly Layer[]>((resolve) =>
    cdp.once("LayerTree.layerTreeDidChange", ({ layers }) => resolve(layers ?? [])),
  );
  await cdp.send("DOM.getDocument", { depth: 0 });
  await cdp.send("LayerTree.enable");
  let area = 0;
  for (const layer of await tree) {
    if (!layer.drawsContent || layer.invisible === true) continue;
    const { backendNodeId } = layer;
    // oxlint-disable-next-line no-await-in-loop -- one CDP call per layer, about a hundred
    const node = backendNodeId === undefined ? null : (await cdp.send("DOM.describeNode", { backendNodeId })).node;
    const attributes = node?.attributes ?? [];
    const scroller = attributes[attributes.indexOf("data-slot") + 1] === "terminal-viewport";
    if (node?.nodeName !== "#document" && !scroller) area += layer.width * layer.height;
  }
  await cdp.send("LayerTree.disable");
  return area;
}

test("50 panes' scrollbars composite no more than their own area past the terminals' scroll layers (#3682)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  for (let pane = 0; pane < PANES; pane += 1) {
    const out = hcOn("host", [
      "run",
      "--bg",
      "--name",
      `layers-${pane}`,
      "--",
      "sh",
      "-c",
      "seq 1 400; exec sleep 3600",
    ]);
    started.push(runAddress(out));
  }
  seedLayout([{ id: "tb-layers", name: "layers", root: gridTree(started) }]);
  await page.goto("/");
  await expect(page.locator("[data-scrollbar-thumb]")).toHaveCount(PANES, { timeout: 120_000 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const barArea = await page.evaluate(() =>
    [...document.querySelectorAll("[data-terminal-scrollbar]")].reduce((sum, bar) => {
      const box = bar.getBoundingClientRect();
      return sum + box.width * box.height;
    }, 0),
  );
  const layered = await layerAreaPastScrollers(await page.context().newCDPSession(page));
  console.log(
    `#3682 layers: ${Math.round(layered)} px past the scroll layers; the bars' own area ${Math.round(barArea)} px`,
  );
  expect(Math.abs(layered - barArea)).toBeLessThanOrEqual(SLACK_PX);
});
