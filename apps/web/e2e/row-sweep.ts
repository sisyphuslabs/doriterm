// The hit test of one row's edges: a real pointer swept across each edge in 0.5 px steps (row-hover-audit.e2e.ts).
import type { Locator, Page } from "@playwright/test";

const SWEEP_PX = 8;
const STEP_PX = 0.5;
/**
 * What the hit test itself cannot tell apart: Chromium and WebKit both answer elementFromPoint for an element from
 * up to 1 px before its leading edge (a box at y = 100 is hit at 99.25 and 99.75, at DPR 1 and 2 alike), so a band of
 * 1 px or less is the probe's floor, not the page's. The control case in row-hover-audit.e2e.ts holds this floor.
 */
export const HIT_SLOP_PX = 1;

export interface EdgeBand {
  readonly edge: "top" | "right" | "bottom" | "left";
  /** px of the sweep inside the drawn box whose hit reached something else. */
  readonly insideMiss: number;
  /** px of the sweep outside the drawn box whose hit reached the row. */
  readonly outsideHit: number;
  /** what a miss inside the drawn box reached instead. */
  readonly missedTo: string | null;
}
/** The drawn box of the row as the page lays it out now. */
export const drawnBox = (target: Locator, drawn: string) =>
  target.evaluate((element, selector) => {
    const box = (element.closest(selector) ?? element).getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }, drawn);

/**
 * Moves the pointer to one sample and asks the page what it hits there: the row (its target, or a control of its own
 * group), or something else. A hover-revealed control is only hit-testable while the pointer is on its row, so every
 * sample is a real pointer move, not a hit test alone.
 */
async function sample(page: Page, target: Locator, scope: string, x: number, y: number) {
  await page.mouse.move(x, y);
  return target.evaluate(
    (element, [scopeSelector, px, py]) => {
      const hit = document.elementFromPoint(px, py);
      if (hit === null) return { row: false, what: "nothing" };
      const group = element.closest(scopeSelector) ?? element;
      const control = hit.closest(
        'button, a, summary, [role="menuitem"], [role="treeitem"], [role="tab"], [role="option"]',
      );
      const row = element.contains(hit) || (control !== null && group.contains(control));
      const label =
        (control ?? hit).getAttribute("aria-label") ?? (control ?? hit).textContent?.trim().slice(0, 24) ?? "";
      return { row, what: `${(control ?? hit).tagName.toLowerCase()} "${label}"` };
    },
    [scope, x, y] as const,
  );
}

/**
 * Sweeps each edge of the drawn box from SWEEP_PX outside to SWEEP_PX inside, across its middle: a halo or a neighbour's
 * overlap runs the whole length of an edge (#3474's band did), and one line keeps a room of rows to about a minute.
 */
export async function sweepEdges(page: Page, target: Locator, drawn: string, scope: string): Promise<EdgeBand[]> {
  const box = await drawnBox(target, drawn);
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  // Samples sit a quarter step off the pixel grid, so none falls exactly on an edge and each is inside or outside.
  const offsets: number[] = [];
  for (let at = -SWEEP_PX + STEP_PX / 2; at < SWEEP_PX; at += STEP_PX) offsets.push(at);
  const edges = ["top", "right", "bottom", "left"] as const;
  const bands: EdgeBand[] = [];
  for (const edge of edges) {
    let insideMiss = 0;
    let outsideHit = 0;
    let missedTo: string | null = null;
    for (const along of [1 / 2]) {
      let lineMiss = 0;
      let lineHit = 0;
      for (const offset of offsets) {
        // `offset` < 0 is outside the drawn box, > 0 inside.
        const point =
          edge === "top"
            ? { x: box.x + box.width * along, y: box.y + offset }
            : edge === "bottom"
              ? { x: box.x + box.width * along, y: box.y + box.height - offset }
              : edge === "left"
                ? { x: box.x + offset, y: box.y + box.height * along }
                : { x: box.x + box.width - offset, y: box.y + box.height * along };
        if (point.x < 0 || point.y < 0 || point.x >= viewport.width || point.y >= viewport.height) continue;
        const inside = offset > 0;
        // oxlint-disable-next-line no-await-in-loop -- one pointer, moved sample by sample: each hit test follows its move
        const got = await sample(page, target, scope, point.x, point.y);
        if (inside && !got.row) {
          lineMiss += STEP_PX;
          missedTo = got.what;
        }
        if (!inside && got.row) lineHit += STEP_PX;
      }
      insideMiss = Math.max(insideMiss, lineMiss);
      outsideHit = Math.max(outsideHit, lineHit);
    }
    bands.push({ edge, insideMiss, outsideHit, missedTo });
  }
  return bands;
}
