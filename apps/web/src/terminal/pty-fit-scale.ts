import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import type { HostSize } from "./host-size.ts";

export interface PtyFitMetrics {
  /** Scale factor in (0, 1] applied to `.term-grid` so all PTY columns fit inside the terminal's content box. */
  readonly scale: number;
  /** Natural unscaled width of the PTY grid in CSS px (accounting for GPU canvas DPR rounding). */
  readonly gridWidth: number;
}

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

/** Clears any fit-to-width transform from `.term-grid` so wterm measures and draws at native 1:1 scale. */
export function clearPtyFitScale(element: HTMLElement): void {
  delete element.dataset["ptyFitScale"];
  const grid = element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) return;
  grid.style.width = "";
  grid.style.transformOrigin = "";
  grid.style.transform = "";
  grid.style.marginBottom = "";
}

/** Measures the terminal's unscaled cell width from wterm's own CSS variable or its `.term-size-probe` on `.wterm`. */
function unscaledCharWidth(element: HTMLElement): number {
  const fromVar = px(element.style.getPropertyValue("--term-cell-width"));
  if (fromVar > 0) return fromVar;
  return element.querySelector(".term-size-probe")?.getBoundingClientRect().width ?? 0;
}

/**
 * Fits `.term-grid` (both DOM rows and the WebGL `.term-gpu-canvas` inside it) into the terminal's inner content box
 * when following a wider PTY (#3406), compensating vertical layout height so scroll ends at the bottom row.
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
  grid.style.width = `${gridWidth}px`;
  grid.style.transformOrigin = "top left";
  grid.style.transform = `scale(${scale})`;
  const naturalHeight = grid.offsetHeight;
  grid.style.marginBottom = naturalHeight > 0 ? `${-(naturalHeight * (1 - scale))}px` : "";
  element.dataset["ptyFitScale"] = scale.toFixed(4);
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
    const stopFollowing = hostSize.onFollowingPty((following) => {
      if (following) applyPtyFitScale(wt);
      else clearPtyFitScale(element);
    });
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    if (grid !== null) observer.observe(grid);
    window.addEventListener("resize", sync);
    document.fonts.addEventListener("loadingdone", sync);
    const stopGpu = wt.onGpuDrawn(sync);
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
