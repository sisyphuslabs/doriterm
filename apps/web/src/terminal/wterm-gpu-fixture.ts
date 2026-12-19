import { join } from "node:path";
import { wtermDist } from "./wterm-gpu-fakes.ts";

/** The patched package exposes these internals only through its installed JavaScript files. */
interface RendererFixture {
  cols: number;
  rows: number;
  rowEls: object[];
  gpu: unknown;
  gpuShown: boolean;
  gpuPlaced: boolean;
  gpuAllDirty: boolean;
  gpuCore: object | null;
  gpuCoreCursor: object | null;
  gpuViewport: object | null;
  readonly gpuWanted: boolean;
  readonly _skipGpuOnce: boolean;
  readonly bitmapsReleased: boolean;
  readonly staleRows: Set<number>;
  render: (core: object, viewport: object) => void;
  setSelectedCells(cells: readonly { row: object; from: number; to: number }[]): void;
  releaseBitmaps(): void;
  releasePendingBitmaps(): void;
  destroy(): void;
  _observeHost(): void;
  _drawGpu(): void;
  _syncGpuFramed(): void;
  _gpuFrame(core: object, viewport: object, resized: boolean): boolean;
}

function hasMethods(value: unknown, names: readonly string[]): boolean {
  return (
    typeof value === "object" && value !== null && names.every((key) => typeof Reflect.get(value, key) === "function")
  );
}

function isRenderer(value: unknown): value is RendererFixture {
  return (
    typeof value === "object" &&
    value !== null &&
    "staleRows" in value &&
    value.staleRows instanceof Set &&
    hasMethods(value, [
      "render",
      "setSelectedCells",
      "releaseBitmaps",
      "releasePendingBitmaps",
      "destroy",
      "_observeHost",
      "_drawGpu",
      "_syncGpuFramed",
      "_gpuFrame",
    ])
  );
}

const rendererModule: unknown = await import(join(wtermDist, "renderer.js"));
if (
  !rendererModule ||
  typeof rendererModule !== "object" ||
  !("Renderer" in rendererModule) ||
  typeof rendererModule.Renderer !== "function" ||
  !("BITMAP_RELEASE_MS" in rendererModule) ||
  typeof rendererModule.BITMAP_RELEASE_MS !== "number"
)
  throw new Error("missing patched renderer exports");
export const BITMAP_RELEASE_MS = rendererModule.BITMAP_RELEASE_MS;
const Renderer = rendererModule.Renderer;

export function makeGpuRenderer(container: object, colorHost: object): RendererFixture {
  const renderer: unknown = Reflect.construct(Renderer, [container, { renderer: "webgl", colorHost }]);
  if (!isRenderer(renderer)) throw new Error("unexpected patched renderer");
  return renderer;
}

interface Grid {
  readonly contextLost: boolean;
  readonly canvas: { readonly width: number };
  readonly ctx: unknown;
  configure(cols: number, rows: number, metrics: object, palette: object): boolean;
  draw(): void;
  destroy(): void;
}

interface GridClass {
  readonly recovering: boolean;
  create: () => Grid | null;
}

function isGridClass(value: unknown): value is GridClass {
  return (
    typeof value === "function" &&
    "create" in value &&
    typeof value.create === "function" &&
    "recovering" in value &&
    typeof value.recovering === "boolean" &&
    hasMethods(value.prototype, ["configure", "draw", "destroy"])
  );
}

/** A query string gives context-loss tests their own recovery budget. Keep the original class for static method overrides. */
export async function loadGpuGrid(tag?: string): Promise<GridClass> {
  const path = join(wtermDist, "gpu-renderer.js");
  const mod: unknown = await import(tag === undefined ? path : `${path}?${tag}`);
  if (!mod || typeof mod !== "object" || !("GpuGrid" in mod) || !isGridClass(mod.GpuGrid)) {
    throw new Error("unexpected patched GPU grid");
  }
  return mod.GpuGrid;
}

interface SharedContext {
  readonly batch: readonly unknown[];
  readonly canvas: { width: number; height: number };
  flush: () => void;
  resize: (width: number, height: number) => void;
}

function isContext(ctx: unknown): ctx is SharedContext {
  if (!ctx || typeof ctx !== "object" || !("canvas" in ctx)) return false;
  const { canvas } = ctx;
  return (
    !!canvas &&
    typeof canvas === "object" &&
    "width" in canvas &&
    typeof canvas.width === "number" &&
    "height" in canvas &&
    typeof canvas.height === "number" &&
    "batch" in ctx &&
    Array.isArray(ctx.batch) &&
    hasMethods(ctx, ["flush", "resize"])
  );
}

export function sharedContext(ctx: unknown): SharedContext {
  if (!isContext(ctx)) throw new Error("expected the shared GPU context");
  return ctx;
}
