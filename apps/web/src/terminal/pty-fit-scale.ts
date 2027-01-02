import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import type { HostSize } from "./host-size.ts";

export interface PtyFitMetrics {
  /** Scale factor in (0, 1] applied to `.term-grid` so all PTY columns fit inside the terminal's content box. */
  readonly scale: number;
  /** Natural unscaled width of the PTY grid in CSS px (accounting for GPU canvas DPR rounding). */
  readonly gridWidth: number;
}

interface AppliedPtyFit {
  readonly wt: WTerm;
  readonly scale: number;
  readonly grid: HTMLElement;
  readonly width: string;
  readonly transform: string;
  readonly marginBottom: string;
  readonly fitScale: string;
}

/** Tracks the last fit scale applied to each `.wterm` element so unchanged frames skip all DOM writes. */
const appliedFits = new WeakMap<HTMLElement, AppliedPtyFit>();

/**
 * Computes the horizontal scale factor needed to fit `cols` columns of width `charWidth` inside `contentWidth` without
 * right-edge clipping (#3406). Returns `{ scale: 1, gridWidth }` when the grid already fits or inputs are unset.
 */
export function computePtyFitScale(contentWidth: number, cols: number, charWidth: number, dpr: number): PtyFitMetrics {
  if (!(contentWidth > 0) || !(cols > 0) || !(charWidth > 0)) return { scale: 1, gridWidth: 0 };
  const ratio = dpr > 0 ? dpr : 1;
  const natural = cols * charWidth;
  const gridWidth = Math.max(natural, Math.round(natural * ratio) / ratio);
  if (gridWidth <= contentWidth) return { scale: 1, gridWidth };
  return { scale: contentWidth / gridWidth, gridWidth };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

/** The scale `.term-grid` is shown at inside `element`: 1 unless it follows a wider PTY. */
export const ptyFitScaleOf = (element: HTMLElement): number => appliedFits.get(element)?.scale ?? 1;

/**
 * The width a cell takes on screen, for whatever is placed or hit-tested over the grid from outside it. wterm writes the
 * cell's own width on the terminal's style, so this is read without a style flush; NaN before it has measured one.
 */
export const shownCellWidth = (element: HTMLElement): number =>
  Number.parseFloat(element.style.getPropertyValue("--term-cell-width")) * ptyFitScaleOf(element);

/** Clears any fit-to-width transform from `.term-grid` so wterm measures and draws at native 1:1 scale. */
export function clearPtyFitScale(element: HTMLElement): void {
  const prev = appliedFits.get(element);
  const hasDataset = element.dataset["ptyFitScale"] !== undefined;
  if (prev === undefined && !hasDataset) return;
  prev?.wt.setFitScale(1);
  appliedFits.delete(element);
  if (hasDataset) delete element.dataset["ptyFitScale"];
  const grid = prev?.grid ?? element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) return;
  if (grid.style.width !== "") grid.style.width = "";
  if (grid.style.transformOrigin !== "") grid.style.transformOrigin = "";
  if (grid.style.transform !== "") grid.style.transform = "";
  if (grid.style.marginBottom !== "") grid.style.marginBottom = "";
}

/** Measures the terminal's unscaled cell width from wterm's own CSS variable or its `.term-size-probe` on `.wterm`. */
function unscaledCharWidth(element: HTMLElement): number {
  const fromVar = px(element.style.getPropertyValue("--term-cell-width"));
  if (fromVar > 0) return fromVar;
  return element.querySelector(".term-size-probe")?.getBoundingClientRect().width ?? 0;
}

/**
 * Fits `.term-grid` (both DOM rows and the WebGL `.term-gpu-canvas` inside it) into the terminal's inner content box
 * when following a wider PTY (#3406), compensating vertical layout height so scroll ends at the bottom row. wterm is told
 * the scale before the transform changes, so the history it draws, its scrolling and its input field match (#5564).
 */
export function applyPtyFitScale(wt: WTerm): void {
  const element = wt.element;
  const grid = element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) return;
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const contentWidth =
    rect.width -
    px(style.paddingLeft) -
    px(style.paddingRight) -
    px(style.borderLeftWidth) -
    px(style.borderRightWidth);
  const dpr = element.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const { scale, gridWidth } = computePtyFitScale(contentWidth, wt.cols, unscaledCharWidth(element), dpr);
  if (scale >= 1) {
    clearPtyFitScale(element);
    return;
  }
  const naturalHeight = grid.offsetHeight;
  const width = `${gridWidth}px`;
  const transform = `scale(${scale})`;
  const marginBottom = naturalHeight > 0 ? `${-(naturalHeight * (1 - scale))}px` : "";
  const fitScale = scale.toFixed(4);
  const prev = appliedFits.get(element);
  const sameGrid = prev !== undefined && prev.grid === grid && element.dataset["ptyFitScale"] === prev.fitScale;
  if (sameGrid && prev.width === width && prev.transform === transform && prev.marginBottom === marginBottom) {
    return;
  }
  wt.setFitScale(scale);
  if (!sameGrid || prev.width !== width) grid.style.width = width;
  if (!sameGrid) grid.style.transformOrigin = "top left";
  if (!sameGrid || prev.transform !== transform) grid.style.transform = transform;
  if (!sameGrid || prev.marginBottom !== marginBottom) {
    if (marginBottom !== "" || grid.style.marginBottom !== "") grid.style.marginBottom = marginBottom;
  }
  if (!sameGrid || prev.fitScale !== fitScale) element.dataset["ptyFitScale"] = fitScale;
  appliedFits.set(element, { wt, scale, grid, width, transform, marginBottom, fitScale });
}

/**
 * Scales a terminal that is following another viewer's wider PTY (`hostSize.followingPty`) so all columns stay visible
 * without right-edge clipping on phones, foldables (cover and unfolded screens), and narrow panes (#3406). Restores
 * native 1:1 scale synchronously before `fitOwnBox()` whenever this view reclaims or leads the PTY again.
 */
export function usePtyFitScale(wt: WTerm | null, hostSize: HostSize): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const grid = element.querySelector<HTMLElement>(".term-grid");
    const sync = (): void => {
      if (hostSize.followingPty) applyPtyFitScale(wt);
      else clearPtyFitScale(element);
    };
    const onGpuDrawn = (): void => {
      if (hostSize.followingPty) applyPtyFitScale(wt);
    };
    const stopFollowing = hostSize.onFollowingPty((following) => {
      if (following) applyPtyFitScale(wt);
      else clearPtyFitScale(element);
    });
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    if (grid !== null) observer.observe(grid);
    window.addEventListener("resize", sync);
    document.fonts.addEventListener("loadingdone", sync);
    const stopGpu = wt.onGpuDrawn(onGpuDrawn);
    sync();
    return () => {
      stopFollowing();
      observer.disconnect();
      window.removeEventListener("resize", sync);
      document.fonts.removeEventListener("loadingdone", sync);
      stopGpu();
      clearPtyFitScale(element);
    };
  }, [wt, hostSize]);
}
