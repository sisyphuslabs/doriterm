import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { INDICATOR_MIN_MS, SPINNER_DELAY_MS } from "@doriface/ui";
import { QuietBusy } from "./quiet-busy.tsx";
import { findAll, mountQuietBusyEnv, type QuietBusyEnv } from "./quiet-busy-dom.test-support.ts";

const envs: QuietBusyEnv[] = [];

function createEnv(opts?: { readonly reducedMotion?: boolean; readonly dataMotion?: string }): QuietBusyEnv {
  const env = mountQuietBusyEnv(opts);
  envs.push(env);
  return env;
}

afterEach(async () => {
  await Promise.all(
    envs
      .splice(0)
      .toReversed()
      .map((env) => env.cleanup()),
  );
});

describe("QuietBusy terminal inward cipher & fade lifecycle", () => {
  test("fast attach (< delay) never mounts the matrix canvas, runs 0 rAFs, and skips fade-out", async () => {
    const env = createEnv();
    await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
    await env.advanceTime(SPINNER_DELAY_MS - 100);
    expect(findAll(env.container, (el) => el.tagName === "CANVAS")).toHaveLength(0);
    expect(env.doc.rafRequests).toBe(0);

    await env.render(<QuietBusy surface="terminal" busy={false} label="Opening terminal" text="Opening…" />);
    expect(env.container.childNodes).toHaveLength(0);
    expect(env.doc.animations).toHaveLength(0);
  });

  test("slow attach fades in pill-free cipher canvas + sr-only status, pauses on hidden tab, dissolves smoothly with subtle pull-in scale, and cancels rAF on exit", async () => {
    const env = createEnv();
    await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
    await env.advanceTime(SPINNER_DELAY_MS);

    expect(findAll(env.container, (el) => el.getAttribute("role") === "status")).toHaveLength(1);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-matrix")).toHaveLength(1);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-pill")).toHaveLength(0);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "spinner")).toHaveLength(0);
    const srOnly = findAll(env.container, (el) => el.className.includes("sr-only"));
    expect(srOnly).toHaveLength(1);
    expect(srOnly[0]?.textContent).toBe("Opening…");
    expect(env.doc.pendingRafs.size).toBe(1);
    expect(env.doc.canvasDraws).toBeGreaterThanOrEqual(1);

    // Fade-in WAAPI animation is compositor-only opacity 0 -> 1.
    expect(env.doc.animations).toHaveLength(1);
    expect(env.doc.animations[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);

    // Steps draw cleanly and pause completely when document.hidden becomes true.
    env.doc.runNextFrame(50);
    env.doc.runNextFrame(100);
    expect(env.doc.canvasDraws).toBeGreaterThanOrEqual(3);

    env.doc.dispatchVisibility(true);
    expect(env.doc.pendingRafs.size).toBe(0);
    env.doc.dispatchVisibility(false);
    expect(env.doc.pendingRafs.size).toBe(1);

    // Finishing busy holds the minimum 500ms, then transitions to exiting dissolve (role="status" gone, rAF cancelled).
    await env.render(<QuietBusy surface="terminal" busy={false} label="Opening terminal" text="Opening…" />);
    await env.advanceTime(INDICATOR_MIN_MS - 1);
    expect(findAll(env.container, (el) => el.getAttribute("role") === "status")).toHaveLength(1);

    await env.advanceTime(1);
    expect(findAll(env.container, (el) => el.getAttribute("role") === "status")).toHaveLength(0);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-exit")).toHaveLength(1);
    expect(env.doc.pendingRafs.size).toBe(0);

    // Exit animation dissolves on the compositor with subtle scale 1 -> 1.04, then unmounts completely.
    const exitAnim = env.doc.animations[1];
    expect(exitAnim?.keyframes).toEqual([
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(1.04)" },
    ]);
    await act(async () => {
      exitAnim?.finish();
      await Promise.resolve();
    });
    expect(env.container.childNodes).toHaveLength(0);
  });

  test("unmounting while active cancels rAF deterministically with zero leaks", async () => {
    const env = createEnv();
    await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
    await env.advanceTime(SPINNER_DELAY_MS);
    expect(env.doc.pendingRafs.size).toBe(1);

    await env.unmount();
    expect(env.doc.pendingRafs.size).toBe(0);
    expect(env.doc.rafCancels).toBeGreaterThanOrEqual(1);
  });

  test("prefers-reduced-motion: reduce renders static single-frame cipher canvas with zero rAF and opacity-only fade-out", async () => {
    const env = createEnv({ reducedMotion: true });
    await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
    await env.advanceTime(SPINNER_DELAY_MS);

    const canvas = findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-matrix");
    expect(canvas).toHaveLength(1);
    expect(canvas[0]?.getAttribute("data-motion-state")).toBe("static");
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-pill")).toHaveLength(0);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "spinner")).toHaveLength(0);
    expect(env.doc.canvasDraws).toBe(1);
    expect(env.doc.rafRequests).toBe(0);

    await env.render(<QuietBusy surface="terminal" busy={false} label="Opening terminal" text="Opening…" />);
    await env.advanceTime(INDICATOR_MIN_MS);
    expect(env.doc.animations[1]?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  test("Animation style Off (data-motion='off') renders static single-frame cipher canvas with zero rAF and no visible pill", async () => {
    const env = createEnv({ dataMotion: "off" });
    await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
    await env.advanceTime(SPINNER_DELAY_MS);

    const canvas = findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-matrix");
    expect(canvas).toHaveLength(1);
    expect(canvas[0]?.getAttribute("data-motion-state")).toBe("static");
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "terminal-opening-pill")).toHaveLength(0);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "spinner")).toHaveLength(0);
    expect(env.doc.canvasDraws).toBe(1);
    expect(env.doc.rafRequests).toBe(0);
  });

  test("surface='chrome' keeps its spinner and renders no matrix canvas", async () => {
    const env = createEnv();
    await env.render(<QuietBusy surface="chrome" busy label="Loading workspace" text="Loading workspace…" />);
    await env.advanceTime(SPINNER_DELAY_MS);

    expect(findAll(env.container, (el) => el.getAttribute("role") === "status")).toHaveLength(1);
    expect(findAll(env.container, (el) => el.getAttribute("data-slot") === "spinner")).toHaveLength(1);
    expect(findAll(env.container, (el) => el.tagName === "CANVAS")).toHaveLength(0);
  });

  test("re-reads theme CSS variables live on color-scheme changes without stale cached colors (Nord -> Light -> Dark)", async () => {
    const originalStyle = globalThis.getComputedStyle;
    const vars = new Map<string, string>([
      ["--term-bg", "#2e3440"],
      ["--term-fg", "#d8dee9"],
      ["--term-color-2", "#a3be8c"],
      ["--term-color-6", "#88c0d0"],
    ]);
    globalThis.getComputedStyle = (() => ({
      getPropertyValue: (name: string) => vars.get(name) ?? "",
    })) as unknown as typeof globalThis.getComputedStyle;

    try {
      const env = createEnv();
      await env.render(<QuietBusy surface="terminal" busy label="Opening terminal" text="Opening…" />);
      await env.advanceTime(SPINNER_DELAY_MS);
      const canvas = findAll(env.container, (el) => el.tagName === "CANVAS")[0];
      expect(canvas?.getAttribute("data-matrix-scheme")).toBe("dark");
      expect(env.doc.lastFrameColors.some((c) => c.startsWith("rgba(216,222,233,"))).toBe(true);

      vars.set("--term-bg", "#e5e9f0");
      vars.set("--term-fg", "#414858");
      env.dispatchMediaChange("(prefers-color-scheme: dark)");
      expect(canvas?.getAttribute("data-matrix-scheme")).toBe("light");
      expect(env.doc.lastFrameColors.some((c) => c.startsWith("rgba(65,72,88,"))).toBe(true);

      vars.set("--term-bg", "#161513");
      vars.set("--term-fg", "#d8d4cb");
      env.dispatchMediaChange("(prefers-color-scheme: dark)");
      expect(canvas?.getAttribute("data-matrix-scheme")).toBe("dark");
      expect(env.doc.lastFrameColors.some((c) => c.startsWith("rgba(216,212,203,"))).toBe(true);
    } finally {
      globalThis.getComputedStyle = originalStyle;
    }
  });
});
