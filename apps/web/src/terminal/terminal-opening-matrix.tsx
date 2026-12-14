import { REDUCED_MOTION_QUERY, reducedMotion } from "@doriface/ui";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { appearanceStore } from "../appearance/appearance.ts";
import {
  MATRIX_STEP_MS,
  createMatrixState,
  drawMatrixFrame,
  resolveMatrixPalette,
  stepMatrix,
  type MatrixPalette,
  type MatrixState,
} from "./opening-matrix-engine.ts";

/** Subscribes to both system `prefers-reduced-motion` and Doriterm's `data-motion="off"` attribute on `<html>`. */
function subscribeReducedMotion(listener: () => void): () => void {
  const stops: (() => void)[] = [];
  if (typeof globalThis.matchMedia === "function") {
    const media = globalThis.matchMedia(REDUCED_MOTION_QUERY);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", listener);
      stops.push(() => media.removeEventListener("change", listener));
    }
  }
  const root = globalThis.document?.documentElement;
  if (root !== undefined && typeof MutationObserver === "function") {
    const observer = new MutationObserver(listener);
    observer.observe(root, { attributes: true, attributeFilter: ["data-motion"] });
    stops.push(() => observer.disconnect());
  }
  return () => {
    for (const stop of stops) stop();
  };
}

function readReducedMotion(): boolean {
  const off = globalThis.document?.documentElement?.dataset?.["motion"] === "off";
  if (typeof globalThis.matchMedia !== "function") return off;
  return reducedMotion();
}

/** Reactive reduced-motion state: true when `prefers-reduced-motion: reduce` OR Animation style is `Off`. */
export function useOpeningReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

function stepIntervalMs(): number {
  return globalThis.document?.documentElement?.dataset?.["motion"] === "snappy"
    ? MATRIX_STEP_MS.snappy
    : MATRIX_STEP_MS.natural;
}

/**
 * Lightweight DPR-aware `<canvas>` driving the terminal `Opening…` inward-converging cipher field.
 *
 * - Runs a single throttled `requestAnimationFrame` loop (~26–31 fps) only while `active && !reduced && !document.hidden`.
 * - Under `reduced` (`prefers-reduced-motion: reduce` or `Animation: Off`), paints a single crisp static inward-depth
 *   cipher frame with zero `requestAnimationFrame` loop, still updating live if the theme changes.
 * - Immediately cancels its rAF when `active` flips false (keeping the final painted frame on screen during fade-out),
 *   when `document.hidden` becomes true, or on unmount.
 */
export function TerminalOpeningMatrix({
  active,
  reduced = false,
}: {
  readonly active: boolean;
  readonly reduced?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<MatrixState | null>(null);
  const paletteRef = useRef<MatrixPalette | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return undefined;

    const doc = canvas.ownerDocument;
    const win = doc.defaultView ?? globalThis;
    let rafId: number | null = null;
    let lastStepAt = 0;

    const refreshPalette = (): void => {
      const palette = resolveMatrixPalette(canvas);
      paletteRef.current = palette;
      canvas.setAttribute("data-matrix-scheme", palette.isLight ? "light" : "dark");
      if (stateRef.current !== null) drawMatrixFrame(ctx, stateRef.current, palette);
    };

    const syncSurface = (): void => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width || canvas.clientWidth || 320));
      const height = Math.max(1, Math.round(rect.height || canvas.clientHeight || 240));
      const dpr = Math.min(Math.max(1, win.devicePixelRatio || 1), 2);
      const pixelW = Math.round(width * dpr);
      const pixelH = Math.round(height * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const current = stateRef.current;
      const nextState =
        current === null || current.width !== width || current.height !== height
          ? createMatrixState(width, height)
          : current;
      stateRef.current = nextState;
      refreshPalette();
    };

    const stopLoop = (): void => {
      if (rafId !== null) {
        win.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number): void => {
      rafId = null;
      if (!active || reduced || doc.hidden) return;
      const state = stateRef.current;
      const palette = paletteRef.current;
      if (state !== null && palette !== null) {
        if (lastStepAt === 0 || now - lastStepAt >= stepIntervalMs()) {
          stepMatrix(state);
          drawMatrixFrame(ctx, state, palette);
          lastStepAt = now;
        }
      }
      rafId = win.requestAnimationFrame(tick);
    };

    const startLoop = (): void => {
      if (!active || reduced || doc.hidden || rafId !== null) return;
      lastStepAt = 0;
      rafId = win.requestAnimationFrame(tick);
    };

    // Draw once when first mounting or active; when transitioning active -> false (fade-out), preserve the last painted frame.
    if (stateRef.current === null || active) syncSurface();
    if (!active) return undefined;

    if (!reduced) startLoop();

    const onVisibilityChange = (): void => {
      if (doc.hidden) stopLoop();
      else startLoop();
    };
    if (!reduced) doc.addEventListener("visibilitychange", onVisibilityChange);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => syncSurface());
      resizeObserver.observe(canvas);
    }

    // Re-resolve palette immediately whenever Appearance, system color scheme, or root theme attributes change live.
    const unsubscribeAppearance = appearanceStore.subscribe(refreshPalette);

    let schemeMedia: MediaQueryList | null = null;
    if (typeof globalThis.matchMedia === "function") {
      const candidate = globalThis.matchMedia("(prefers-color-scheme: dark)");
      if (typeof candidate.addEventListener === "function") {
        schemeMedia = candidate;
        schemeMedia.addEventListener("change", refreshPalette);
      }
    }

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver === "function" && doc.documentElement !== null) {
      themeObserver = new MutationObserver(refreshPalette);
      themeObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ["style", "data-theme", "class", "data-motion"],
      });
    }

    return () => {
      stopLoop();
      if (!reduced) doc.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribeAppearance();
      schemeMedia?.removeEventListener("change", refreshPalette);
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
    };
  }, [active, reduced]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-slot="terminal-opening-matrix"
      data-motion-state={reduced ? "static" : active ? "running" : "paused"}
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}
