import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import type { TerminalConfig } from "../ghostty/config.ts";
import { wideGlyphScaler } from "./face-scales.ts";
import { fitGrid } from "./host-size.ts";
import { applyFontMetrics } from "./font-metrics.ts";

/**
 * Applies the font's native cell grid and fallback scales again after a config, font load, or display change, and once
 * more when a view that had no layout (mounted in a tab or space not shown) is first laid out, which is when its font
 * can first be measured (#645).
 */
export function useTerminalFont(wt: WTerm | null, config: TerminalConfig): void {
  useEffect(() => {
    if (wt === null) return undefined;
    let measured = false;
    let measuredDpr = 0;
    const preview = (): string => wt.element.style.getPropertyValue("--term-font-pixels");
    let measuredPreview = "";
    const apply = (): void => {
      measured = applyFontMetrics(wt.element);
      measuredDpr = window.devicePixelRatio;
      measuredPreview = preview();
      fitGrid(wt);
      wt.setWideGlyphScale(wideGlyphScaler(wt.element));
    };
    // wterm already fits the box in its ResizeObserver. A display change can change pixel rounding
    // and a pinch can override the font before its size reaches the config.
    const checkDisplay = (): void => {
      if (window.devicePixelRatio !== measuredDpr || preview() !== measuredPreview) apply();
    };
    // WebKit can lay out a downloaded face before reporting loadingdone. The
    // terminal's existing W probe changes width even when the pane stays put.
    const probe = wt.element.querySelector(".term-size-probe");
    let advance = 0;
    const shown = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.contentRect.width;
        if (width <= 0) continue;
        if (entry.target === probe) {
          const changed = advance > 0 && advance !== width;
          advance = width;
          if (changed) apply();
        } else if (!measured) apply();
      }
    });
    if (probe !== null) shown.observe(probe);
    shown.observe(wt.element);
    // A font can finish after the viewport changes but before resize pins the old box (#2475).
    // Measure once next frame, after the pin, the config stylesheet and the cache reset in face-scales.ts.
    let frame: number | null = null;
    const schedule = (): void => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        apply();
      });
    };
    schedule();
    document.fonts.addEventListener("loadingdone", schedule);
    window.addEventListener("resize", checkDisplay);
    return () => {
      shown.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", schedule);
      window.removeEventListener("resize", checkDisplay);
    };
  }, [wt, config]);
}
