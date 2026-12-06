// What one interactive row does under a fine pointer, measured edge by edge (row-hover-audit.e2e.ts states the rule).
import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect } from "./fixtures.ts";
import { drawnBox, type EdgeBand, HIT_SLOP_PX, sweepEdges } from "./row-sweep.ts";

export type Rule = "hit" | "selected" | "press" | "timing";

/** The properties a hover, a press or a selection may change on a row; transitions are read for these. */
const PROPS = [
  "background-color",
  "color",
  "border-top-color",
  "box-shadow",
  "opacity",
  "transform",
  "scale",
  "translate",
] as const;

interface Snapshot {
  readonly values: Readonly<Record<string, string>>;
  /** ms of duration + delay the element's transition gives each property, 0 when it does not transition it. */
  readonly transition: Readonly<Record<string, number>>;
}
export interface Audit {
  readonly row: string;
  readonly hit: readonly EdgeBand[];
  /** px a tab may reach past its left and right edges: half the gap between its strip's tabs (DESIGN.md 6). */
  readonly gapFill: number;
  readonly selectedChanges: readonly string[];
  /** largest change of the target's or the drawn box's x, y, width or height while pressed, px. */
  readonly pressShift: number;
  readonly pressShiftOf: string | null;
  readonly hoverIn: Readonly<Record<string, number>>;
  readonly hoverOut: Readonly<Record<string, number>>;
  readonly pressIn: Readonly<Record<string, number>>;
}

export interface RowCase {
  /** the row type, as the findings table names it. */
  readonly row: string;
  readonly target: Locator;
  /** `closest()` selector from the target to the element whose background or border draws the row (default: itself). */
  readonly drawn?: string;
  /** `closest()` selector of the group whose own controls count as the row (a row's trailing actions, a tab's Close). */
  readonly scope?: string;
  /** the row is in its selected state, so hover must not change it. */
  readonly selected?: boolean;
  /** a touch-only row (the phone key bar): it has no hover, so only hit, press and press-in timing apply. */
  readonly touch?: boolean;
  /** where the pointer rests off the row (default: 150 px beside it); a hover-revealed control rests on its row. */
  readonly rest?: () => Promise<{ x: number; y: number }>;
  /** brings the row on screen (a hover-revealed control, an opened menu). */
  readonly prepare?: () => Promise<void>;
  /** a tab among these siblings: its hit area may fill half the gap to its neighbours, so no dead column sits between. */
  readonly gapFill?: string;
}

/** Hover-out eases over --duration-micro (120 ms); a value read off the computed style may round. */
const HOVER_OUT_MS = { min: 100, max: 160 } as const;

export const frames = (page: Page, count = 2) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
        step(n);
      }),
    count,
  );

/** Reads the target's and the drawn box's styles once every transition on them has run to its end. */
async function snapshot(target: Locator, drawn: string): Promise<{ target: Snapshot; drawn: Snapshot }> {
  return target.evaluate(
    async (element, [drawnSelector, props]) => {
      const drawnElement = element.closest(drawnSelector) ?? element;
      await Promise.all(
        [element, drawnElement].flatMap((node) =>
          node.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
        ),
      );
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const read = (node: Element) => {
        const style = getComputedStyle(node);
        const names = style.transitionProperty.split(",").map((name) => name.trim());
        // Computed times are in seconds ("0.12s"); Number.parseFloat reads the number before the unit.
        const durations = style.transitionDuration.split(",").map((value) => Number.parseFloat(value) * 1000);
        const delays = style.transitionDelay.split(",").map((value) => Number.parseFloat(value) * 1000);
        const values: Record<string, string> = {};
        const transition: Record<string, number> = {};
        for (const prop of props) {
          values[prop] = style.getPropertyValue(prop);
          // The last listed name that covers the property wins, as in CSS; durations and delays repeat to the list.
          let found = 0;
          names.forEach((name, at) => {
            const covers = name === "all" || name === prop || (prop === "border-top-color" && name === "border-color");
            if (covers) found = (durations[at % durations.length] ?? 0) + (delays[at % delays.length] ?? 0);
          });
          transition[prop] = found;
        }
        return { values, transition };
      };
      return { target: read(element), drawn: read(drawnElement) };
    },
    [drawn, PROPS] as const,
  );
}

const changed = (a: { target: Snapshot; drawn: Snapshot }, b: { target: Snapshot; drawn: Snapshot }) =>
  (["target", "drawn"] as const).flatMap((part) =>
    PROPS.filter((prop) => a[part].values[prop] !== b[part].values[prop]).map((prop) => ({ part, prop })),
  );

const timings = (
  props: readonly { part: "target" | "drawn"; prop: string }[],
  state: { target: Snapshot; drawn: Snapshot },
): Record<string, number> =>
  Object.fromEntries(props.map(({ part, prop }) => [`${part}.${prop}`, state[part].transition[prop] ?? 0]));

/** Presses the row without letting the press act (no click, no menu choice), and reports how far its box moved. */
async function press(page: Page, target: Locator, drawn: string) {
  // Capture listeners on window run before the app's own (React listens at its root): stopping the press there keeps
  // every handler (a tab's drag, a menu's choice, a click) out of it, while the browser still sets :active. The press
  // also keeps the focus where it is, as the app's own keys do: a phone's terminal would otherwise drop its keyboard.
  // One controller holds the five listeners and takes them all off after the press, whichever of them fired.
  await page.evaluate(() => {
    const guard = new AbortController();
    Object.defineProperty(window, "__rowPress", { value: guard, configurable: true });
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      window.addEventListener(
        type,
        (event) => {
          event.stopImmediatePropagation();
          event.preventDefault();
        },
        { capture: true, signal: guard.signal },
      );
    }
  });
  const rest = await target.evaluate(
    (element, selector) =>
      [element, element.closest(selector) ?? element].map((node) => {
        const r = node.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      }),
    drawn,
  );
  await page.mouse.down();
  // Every frame of the first 250 ms of the press: a press that eases a scale shows on the way, one that snaps at once.
  const shift = await target.evaluate(
    (element, [selector, before]) =>
      new Promise<{ px: number; of: string | null }>((resolve) => {
        const drawnElement = element.closest(selector) ?? element;
        const fields = ["x", "y", "width", "height"];
        let worst = { px: 0, of: null as string | null };
        const start = performance.now();
        const step = () => {
          [element, drawnElement].forEach((node, which) => {
            const r = node.getBoundingClientRect();
            [r.x, r.y, r.width, r.height].forEach((value, at) => {
              const delta = Math.abs(value - (before[which]?.[at] ?? value));
              if (delta > worst.px) worst = { px: delta, of: `${which === 0 ? "target" : "drawn"}.${fields[at]}` };
            });
          });
          if (performance.now() - start < 250) requestAnimationFrame(step);
          else resolve(worst);
        };
        requestAnimationFrame(step);
      }),
    [drawn, rest] as const,
  );
  const pressed = await snapshot(target, drawn);
  await page.mouse.up();
  await page.evaluate(() => {
    const guard: unknown = Reflect.get(window, "__rowPress");
    if (guard instanceof AbortController) guard.abort();
  });
  return { shift, pressed };
}

async function restPoint(page: Page, c: RowCase, drawn: string): Promise<{ x: number; y: number }> {
  if (c.rest !== undefined) return c.rest();
  const box = await drawnBox(c.target, drawn);
  const width = page.viewportSize()?.width ?? 1280;
  const y = box.y + box.height / 2;
  return box.x + box.width + 150 < width ? { x: box.x + box.width + 150, y } : { x: Math.max(1, box.x - 150), y };
}

export async function audit(page: Page, c: RowCase): Promise<Audit> {
  const drawn = c.drawn ?? ":scope";
  const scope = c.scope ?? drawn;
  await c.prepare?.();
  await expect(c.target).toBeVisible();
  // A box read while a dialog or a menu still moves in is not the box it rests at (Settings scales in).
  await atRest(page);
  const away = await restPoint(page, c, drawn);
  const hit = await sweepEdges(page, c.target, drawn, scope);
  await page.mouse.move(away.x, away.y);
  const rest = await snapshot(c.target, drawn);
  const box = await drawnBox(c.target, drawn);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const hovered = await snapshot(c.target, drawn);
  const { shift, pressed } = await press(page, c.target, drawn);
  await page.mouse.move(away.x, away.y);
  await frames(page);
  const hoverChanges = c.touch === true ? [] : changed(rest, hovered);
  return {
    row: c.row,
    hit,
    gapFill: c.gapFill === undefined ? 0 : await halfGap(c.target, drawn, c.gapFill),
    selectedChanges: c.selected === true ? hoverChanges.map(({ part, prop }) => `${part}.${prop}`) : [],
    pressShift: Math.round(shift.px * 100) / 100,
    pressShiftOf: shift.of,
    hoverIn: timings(hoverChanges, hovered),
    hoverOut: timings(hoverChanges, rest),
    pressIn: timings(changed(hovered, pressed), pressed),
  };
}

/** Half the narrowest gap between two neighbouring siblings of the row's strip, px. */
const halfGap = (target: Locator, drawn: string, siblings: string) =>
  target.evaluate(
    (element, [drawnSelector, siblingSelector]) => {
      const own = element.closest(drawnSelector) ?? element;
      const strip = own.closest('[role="tablist"]') ?? own.parentElement?.parentElement ?? document.body;
      const boxes = [...strip.querySelectorAll(siblingSelector)]
        .map((node) => node.getBoundingClientRect())
        .toSorted((a, b) => a.x - b.x);
      const gaps = boxes.slice(1).flatMap((box, at) => {
        const gap = box.left - (boxes[at]?.right ?? box.left);
        return gap > 0 ? [gap] : [];
      });
      return gaps.length === 0 ? 0 : Math.min(...gaps) / 2;
    },
    [drawn, siblings] as const,
  );

/** What each rule found on one row, in the words of the findings table; an empty list is a pass. */
export function violations(a: Audit): Partial<Record<Rule, string>> {
  const found: Partial<Record<Rule, string>> = {};
  // A tab's sides may reach half way into the gap beside it (DESIGN.md 6): that much is the rule, not a violation.
  const outsideAllowed = (band: EdgeBand) =>
    HIT_SLOP_PX + (band.edge === "left" || band.edge === "right" ? a.gapFill : 0);
  const bands = a.hit
    .filter((band) => band.insideMiss > HIT_SLOP_PX || band.outsideHit > outsideAllowed(band))
    .map((band) =>
      [
        band.edge,
        band.outsideHit > outsideAllowed(band) ? `hits ${band.outsideHit} px outside` : "",
        band.insideMiss > HIT_SLOP_PX ? `misses ${band.insideMiss} px inside (to ${band.missedTo})` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  if (bands.length > 0) found.hit = bands.join("; ");
  if (a.selectedChanges.length > 0) found.selected = `hover changes ${a.selectedChanges.join(", ")}`;
  if (a.pressShift > 0.01) found.press = `${a.pressShiftOf} moves ${a.pressShift} px while pressed`;
  const slow = [
    ...Object.entries(a.hoverIn)
      .filter(([, ms]) => ms > 0)
      .map(([prop, ms]) => `hover-in ${prop} ${ms} ms`),
    ...Object.entries(a.hoverOut)
      .filter(([, ms]) => ms < HOVER_OUT_MS.min || ms > HOVER_OUT_MS.max)
      .map(([prop, ms]) => `hover-out ${prop} ${ms} ms`),
    ...Object.entries(a.pressIn)
      .filter(([, ms]) => ms > 0)
      .map(([prop, ms]) => `press-in ${prop} ${ms} ms`),
  ];
  if (slow.length > 0) found.timing = slow.join("; ");
  return found;
}
