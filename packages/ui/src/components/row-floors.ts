import { useLayoutEffect, type RefObject } from "react";

/** The texts of a row that shrink to an ellipsis, from the one that keeps its characters longest. */
export type FloorPart = "name" | "detail" | "machine";

/**
 * How many characters each part keeps, tried in order until the row holds them: five of each, then the machine gives
 * way to three, then the detail, then the name.
 */
const PLANS: readonly Readonly<Record<FloorPart, number>>[] = [
  { name: 5, detail: 5, machine: 5 },
  { name: 5, detail: 5, machine: 3 },
  { name: 5, detail: 3, machine: 3 },
  { name: 3, detail: 3, machine: 3 },
];

const ELLIPSIS = "\u2026";
const segmenter = new Intl.Segmenter();
const charactersOf = (text: string): string[] => [...segmenter.segment(text)].map(({ segment }) => segment);
let pen: CanvasRenderingContext2D | null | undefined;

/**
 * The width of a text's first `count` characters and the ellipsis, never more than the whole text: an ellipsis is
 * wider than many a character, so a name one character past the floor would otherwise get a floor wider than itself
 * and push a gap in after it.
 */
export function floorFor(
  text: string,
  count: number,
  width: (text: string) => number,
  characters: readonly string[] = charactersOf(text),
): number {
  const whole = width(text);
  if (characters.length <= count) return Math.ceil(whole);
  return Math.ceil(Math.min(whole, width(characters.slice(0, count).join("") + ELLIPSIS)));
}

/** A part's text and the font it is drawn in, read once per fit. */
interface PartText {
  readonly role: string | undefined;
  readonly text: string;
  readonly characters: readonly string[];
  readonly font: string;
  readonly spacing: string;
}

function partText(part: HTMLElement): PartText {
  const style = getComputedStyle(part);
  const spacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
  const text = part.textContent ?? "";
  return { role: part.dataset["floor"], text, characters: charactersOf(text), font: style.font, spacing };
}

/**
 * Text widths for one fit. The plans ask for the same texts again (a short name is whole in all four), rows share fonts,
 * and setting the pen's font parses it, so the font is set only when it changes and each text is measured once.
 */
function textWidths(): (part: PartText, text: string) => number {
  const known = new Map<string, number>();
  let font = "";
  let spacing = "";
  return (part, text) => {
    const key = `${part.font}\u0000${part.spacing}\u0000${text}`;
    const seen = known.get(key);
    if (seen !== undefined) return seen;
    pen ??= document.createElement("canvas").getContext("2d");
    if (pen === null) return 0;
    if (font !== part.font) pen.font = font = part.font;
    if (spacing !== part.spacing) pen.letterSpacing = spacing = part.spacing;
    const width = pen.measureText(text).width;
    known.set(key, width);
    return width;
  };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

const isPart = (value: string | undefined): value is FloorPart =>
  value === "name" || value === "detail" || value === "machine";

/** The width of the row's content box, as a ResizeObserver reports it. */
function contentWidth(row: HTMLElement, style: CSSStyleDeclaration): number {
  const edges = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth];
  return row.getBoundingClientRect().width - edges.reduce((sum, edge) => sum + px(edge), 0);
}

/** The width the row has for its parts: its content box minus everything else in it and the gaps between. */
function room(row: HTMLElement, style: CSSStyleDeclaration, content: number, parts: ReadonlySet<Element>): number {
  const children = [...row.children].filter((child) => {
    const position = getComputedStyle(child).position;
    return position !== "absolute" && position !== "fixed";
  });
  const others = children
    .filter((child) => !parts.has(child))
    .reduce((sum, child) => {
      const own = getComputedStyle(child);
      const grows = px(own.flexGrow) > 0;
      return sum + (grows ? 0 : child.getBoundingClientRect().width) + px(own.marginLeft) + px(own.marginRight);
    }, 0);
  return content - others - px(style.columnGap) * Math.max(0, children.length - 1);
}

interface Fit {
  readonly row: HTMLElement;
  readonly content: number;
  readonly parts: readonly HTMLElement[];
  readonly widths: readonly number[];
}

/** The richest plan the row can hold, from reads only, so many rows can be measured before any of them is written. */
function measure(row: HTMLElement, widthOf: (part: PartText, text: string) => number): Fit {
  const style = getComputedStyle(row);
  const content = contentWidth(row, style);
  const parts = [...row.querySelectorAll<HTMLElement>(":scope > [data-floor]")];
  const available = room(row, style, content, new Set(parts));
  const texts = parts.map(partText);
  const size = (plans: readonly Readonly<Record<FloorPart, number>>[]) =>
    plans.map((plan) =>
      texts.map((part) =>
        floorFor(part.text, isPart(part.role) ? plan[part.role] : 3, (text) => widthOf(part, text), part.characters),
      ),
    );
  const sized = size(PLANS);
  if (nameFirst.has(row)) {
    const whole = size([NAME_FIRST])[0] ?? [];
    const named = total(whole) <= available ? whole : nameShare(texts, whole, sized[0] ?? [], available);
    if (named !== undefined) return { row, content, parts, widths: named };
  }
  return { row, content, parts, widths: choose(sized, available) };
}

const total = (widths: readonly number[]): number => widths.reduce((sum, width) => sum + width, 0);

/**
 * The name's share when it cannot be whole: every other part at its floor in `whole` and the name all the room they
 * leave, but no less than its own floor in `floors` (the first PLANS plan); undefined when the row cannot give it that.
 */
function nameShare(
  texts: readonly PartText[],
  whole: readonly number[],
  floors: readonly number[],
  available: number,
): readonly number[] | undefined {
  const at = texts.findIndex((part) => part.role === "name");
  if (at === -1) return undefined;
  const share = Math.floor(available - (total(whole) - (whole[at] ?? 0)));
  if (share < (floors[at] ?? 0)) return undefined;
  return whole.map((width, index) => (index === at ? share : width));
}

/**
 * The richest plan the room holds. When even the narrowest does not fit, its widths shrink in proportion to the room:
 * the parts keep fewer characters, but the row never runs past its edge, so every row's age still ends at one edge.
 */
function choose(sized: readonly (readonly number[])[], available: number): readonly number[] {
  const fits = sized.find((widths) => total(widths) <= available);
  if (fits !== undefined) return fits;
  const narrowest = sized.at(-1) ?? [];
  const scale = Math.max(0, available) / Math.max(1, total(narrowest));
  return narrowest.map((width) => Math.floor(width * scale));
}

/**
 * For a row whose name is what a person reads it by (an agent): the whole name beside the others at the first plan's
 * floors, or, when that does not fit, the name in all the room those floors leave (nameShare below). The others never go
 * below what PLANS would give them first, so every cut text keeps its share (#2864); a row too narrow even for that
 * falls back to PLANS.
 */
const NAME_FIRST: Readonly<Record<FloorPart, number>> = { name: Number.POSITIVE_INFINITY, detail: 5, machine: 5 };

/** Every row on the page that keeps floors, and the content width it was last fitted at. */
const fitted = new Map<HTMLElement, number>();
/** The rows fitted by NAME_FIRST. */
const nameFirst = new WeakSet<HTMLElement>();
const pending = new Set<HTMLElement>();
let observer: ResizeObserver | undefined;

/**
 * Fits rows in two phases, every read and then every write, so a refit of many rows costs one layout rather than one
 * per row: a write between two rows' reads would make the second read lay the page out again.
 */
function fitAll(rows: Iterable<HTMLElement>): void {
  const widthOf = textWidths();
  const fits = [...rows].filter((row) => fitted.has(row) && row.isConnected).map((row) => measure(row, widthOf));
  for (const { row, content, parts, widths } of fits) {
    fitted.set(row, content);
    parts.forEach((part, index) => {
      part.style.minWidth = `${widths[index] ?? 0}px`;
    });
  }
}

/** Fits the rows that mounted or changed text in this commit together, before the browser paints. */
function schedule(row: HTMLElement): void {
  if (pending.size === 0) {
    queueMicrotask(() => {
      const rows = [...pending];
      pending.clear();
      fitAll(rows);
    });
  }
  pending.add(row);
}

/** Refits only the rows whose width changed, so the observer's first report after a fit does no work. */
function resized(entries: readonly ResizeObserverEntry[]): void {
  const changed = entries.flatMap(({ target, contentRect }) => {
    const last = target instanceof HTMLElement ? fitted.get(target) : undefined;
    return target instanceof HTMLElement && last !== undefined && Math.abs(last - contentRect.width) >= 0.5
      ? [target]
      : [];
  });
  if (changed.length > 0) fitAll(changed);
}

const refitEvery = (): void => fitAll(fitted.keys());

function track(row: HTMLElement): void {
  if (observer === undefined) {
    observer = new ResizeObserver(resized);
    document.fonts.addEventListener("loadingdone", refitEvery);
  }
  fitted.set(row, Number.NaN);
  observer.observe(row);
}

function untrack(row: HTMLElement): void {
  fitted.delete(row);
  pending.delete(row);
  observer?.unobserve(row);
}

/**
 * Keeps every `[data-floor]` part of the row a few characters wide before its ellipsis, measured in its own font, and
 * refits when the row resizes, its texts change or a font finishes loading. Every row shares one observer and one
 * batched fit.
 */
export function useRowFloors(
  row: RefObject<HTMLElement | null>,
  texts: string,
  options: { readonly nameFirst?: boolean } = {},
): void {
  const first = options.nameFirst === true;
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) return;
    if (first) nameFirst.add(element);
    else nameFirst.delete(element);
    track(element);
    schedule(element);
    return () => untrack(element);
  }, [row, texts, first]);
}
