/**
 * Pure inward-converging perspective cipher engine and 2D canvas renderer for the terminal `Opening…` state.
 *
 * Monospace cipher streams spawn right along all four viewport borders and accelerate smoothly inward toward
 * the center vanishing point with perspective scale contraction, luminous leading heads, and a crisp vanishing
 * core — expressing entry into the terminal purely through motion with no center pill, orb, or spinner.
 */
import { mixRgb, type MatrixPalette } from "./opening-matrix-palette.ts";

export {
  parseCssRgb,
  relativeLuminance,
  resolveMatrixPalette,
  type MatrixPalette,
  type Rgb,
} from "./opening-matrix-palette.ts";

export interface RadialStream {
  /** Polar angle in radians around the canvas center. */
  readonly angle: number;
  /** Exact distance from center to the viewport border along `angle` (so all 360° fill portrait & landscape evenly). */
  readonly rayMax: number;
  /** Normalized inward progress along the ray: 0 = viewport border, 1 = center vanishing core. */
  progress: number;
  /** Progress step per discrete cadence tick (positive -> moves monotonically inward toward center). */
  readonly speed: number;
  /** Number of trailing glyphs behind the innermost leading head. */
  readonly trail: number;
  /** Progress spacing between consecutive glyphs along the ray. */
  readonly spacing: number;
  /** Depth weight [0..1] modulating crispness and subtle perspective scale. */
  readonly depth: number;
  /** 0 = pure `--term-fg`, 1 = subtle `--term-color-2`, 2 = subtle `--term-color-6`. */
  readonly accent: 0 | 1 | 2;
  /** Active streaming state vs brief breathing cooldown before respawning at the border. */
  active: boolean;
  cooldown: number;
  /** Pre-allocated glyph indices for head + trail cells (mutated in place for zero per-frame GC). */
  readonly glyphs: Uint8Array;
}

export interface MatrixState {
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  readonly maxRadius: number;
  readonly streams: RadialStream[];
  readonly nextRandom: () => number;
}

export const MATRIX_BASE_FONT_SIZE = 14.5;
export const MATRIX_MIN_FONT_SIZE = 7.4;
const CORE_APERTURE_PX = 18;
const GOLDEN_CONJUGATE = 0.6180339887498949;

/** Natural cadence (~26 fps) and Snappy cadence (~31 fps) for crisp terminal glyph steps. */
export const MATRIX_STEP_MS = { natural: 38, snappy: 32 } as const;

/**
 * JetBrains Mono-native glyph pool: hex digits (~62%), code/terminal punctuation (~26%), and subtle
 * box-drawing / geometric accents (~12%). Avoids wide shade blocks and CJK/katakana fallback jitter.
 */
const GLYPH_POOL = "0123456789abcdef0123456789ABCDEF0123456789abcdef:;.·-+=*#/<>[]{}|_~│├┤┬┴┼▸▹◈";

export const MATRIX_GLYPHS: readonly string[] = [...GLYPH_POOL];

/** Deterministic mulberry32 PRNG so tests and captures are reproducible without Math.random noise. */
export function createMatrixRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomGlyphIndex(nextRandom: () => number): number {
  return Math.floor(nextRandom() * MATRIX_GLYPHS.length);
}

/** Exact distance from `(cx, cy)` to the enclosing rectangle border along `angle`. */
function borderRadius(angle: number, cx: number, cy: number): number {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const rx = cos > 1e-4 ? cx / cos : Infinity;
  const ry = sin > 1e-4 ? cy / sin : Infinity;
  return Math.min(rx, ry) * 1.03;
}

/**
 * Maps normalized inward progress `u` (0 = border, 1 = vanishing core) to radial distance in pixels.
 * Strictly decreasing on `[0, 1]` with perspective compression pulling smoothly into the center aperture.
 */
export function radialDistanceAt(progress: number, maxRadius: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return maxRadius * Math.pow(1 - clamped, 1.42);
}

/** Maps normalized inward progress `u` to perspective font size (larger at perimeter, contracting inward). */
export function glyphSizeAt(progress: number, depth: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  const outer = MATRIX_BASE_FONT_SIZE * (0.88 + depth * 0.26);
  const inner = MATRIX_MIN_FONT_SIZE * (0.86 + depth * 0.18);
  return outer + (inner - outer) * Math.pow(clamped, 0.88);
}

function makeStream(index: number, total: number, cx: number, cy: number, nextRandom: () => number): RadialStream {
  const baseAngle = (index / total) * Math.PI * 2;
  const jitter = ((nextRandom() - 0.5) * (Math.PI * 2)) / (total * 1.55);
  const angle = baseAngle + jitter;
  const rayMax = borderRadius(angle, cx, cy);
  const depth = 0.28 + nextRandom() * 0.72;
  const trail = 6 + Math.floor(depth * 4);
  const spacing = 0.046 + nextRandom() * 0.02;
  const speed = 0.018 + depth * 0.02;
  const roll = nextRandom();
  const accent: 0 | 1 | 2 = roll < 0.18 ? 1 : roll < 0.34 ? 2 : 0;
  const glyphs = new Uint8Array(trail + 1);
  for (let i = 0; i < glyphs.length; i += 1) glyphs[i] = randomGlyphIndex(nextRandom);
  // Golden-ratio phase stratification guarantees adjacent rays occupy distinct radial depths at every moment,
  // eliminating quadrant bunching on both frame 0 (static reduced-motion) and continuous playback.
  const cycleSpan = 1.02 + trail * spacing;
  const phase = ((index * GOLDEN_CONJUGATE + nextRandom() * 0.12) % 1) * cycleSpan;
  const active = true;
  const progress = phase;
  const cooldown = 0;
  return { angle, rayMax, progress, speed, trail, spacing, depth, accent, active, cooldown, glyphs };
}

/** Creates a 360° border-fitted inward-converging cipher field sized to `(width, height)`. */
export function createMatrixState(width: number, height: number, seed = 0x51a7c0de): MatrixState {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const cx = safeW / 2;
  const cy = safeH / 2;
  const maxRadius = Math.hypot(cx, cy) * 1.03;
  // Dense enough for lush 360° inward pull-in on 390px phone (~58 rays) and wide desktop (~76 rays).
  const count = Math.max(52, Math.min(76, Math.round(Math.hypot(safeW, safeH) / 16)));
  const nextRandom = createMatrixRng(seed);
  const streams: RadialStream[] = [];
  for (let i = 0; i < count; i += 1) streams.push(makeStream(i, count, cx, cy, nextRandom));
  return { width: safeW, height: safeH, cx, cy, maxRadius, streams, nextRandom };
}

/** Advances every radial stream monotonically inward toward the center core, mutating glyphs in place. */
export function stepMatrix(state: MatrixState): void {
  const { streams, nextRandom } = state;
  for (const stream of streams) {
    if (!stream.active) {
      stream.cooldown -= 1;
      if (stream.cooldown <= 0) {
        stream.active = true;
        stream.progress = -0.02 - nextRandom() * 0.06;
        for (let i = 0; i < stream.glyphs.length; i += 1) stream.glyphs[i] = randomGlyphIndex(nextRandom);
      }
      continue;
    }
    const prevBucket = Math.floor(stream.progress / stream.spacing);
    stream.progress += stream.speed;
    const nextBucket = Math.floor(stream.progress / stream.spacing);
    if (nextBucket > prevBucket) {
      for (let i = stream.glyphs.length - 1; i > 0; i -= 1) {
        stream.glyphs[i] = stream.glyphs[i - 1] ?? 0;
      }
      stream.glyphs[0] = randomGlyphIndex(nextRandom);
    }
    for (let i = 0; i < stream.glyphs.length; i += 1) {
      if (nextRandom() < 0.08) stream.glyphs[i] = randomGlyphIndex(nextRandom);
    }
    const tailProgress = stream.progress - stream.trail * stream.spacing;
    if (tailProgress > 1.02) {
      stream.active = false;
      stream.cooldown = Math.floor(1 + nextRandom() * 5);
    }
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Draws all 360° inward-converging cipher streams cleanly into the invisible vanishing core. */
export function drawMatrixFrame(ctx: CanvasRenderingContext2D, state: MatrixState, palette: MatrixPalette): void {
  const { width, height, cx, cy, streams } = state;
  ctx.clearRect(0, 0, width, height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const headCap = palette.isLight ? 0.78 : 0.92;
  const trailCap = palette.isLight ? 0.44 : 0.5;
  const tintA = mixRgb(palette.fg, palette.accentA, palette.isLight ? 0.34 : 0.42);
  const tintB = mixRgb(palette.fg, palette.accentB, palette.isLight ? 0.34 : 0.42);

  for (const stream of streams) {
    if (!stream.active) continue;
    const cos = Math.cos(stream.angle);
    const sin = Math.sin(stream.angle);
    const headRgb = stream.accent === 1 ? tintA : stream.accent === 2 ? tintB : palette.fg;

    for (let k = stream.trail; k >= 0; k -= 1) {
      const u = stream.progress - k * stream.spacing;
      if (u <= 0.01 || u >= 0.985) continue;

      const r = CORE_APERTURE_PX + radialDistanceAt(u, Math.max(1, stream.rayMax - CORE_APERTURE_PX));
      const x = cx + cos * r;
      const y = cy + sin * r;
      if (x < -16 || x > width + 16 || y < -16 || y > height + 16) continue;

      const isHead = k === 0;
      const depthScale = 0.5 + stream.depth * 0.5;
      // Smooth emergence from viewport edge (u: 0 -> 0.12), crisp convergence mid-field, clean dissolve at core aperture (u: 0.76 -> 0.97).
      const outerFade = smoothstep(0.01, 0.12, u);
      const coreFade = 1 - smoothstep(0.76, 0.97, u);
      const focusBoost = 0.78 + 0.32 * smoothstep(0.2, 0.74, u);
      const baseAlpha = isHead
        ? headCap * depthScale * focusBoost
        : trailCap * depthScale * focusBoost * Math.pow(1 - k / (stream.trail + 1), 1.48);

      const alpha = Math.min(1, baseAlpha * outerFade * coreFade);
      if (alpha < 0.018) continue;

      const size = glyphSizeAt(u, stream.depth);
      const rgb = isHead || k === 1 ? headRgb : palette.fg;
      ctx.font = `${isHead ? 600 : 500} ${size.toFixed(1)}px ${palette.fontFamily}`;
      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})`;
      const glyph = MATRIX_GLYPHS[stream.glyphs[k] ?? 0] ?? "0";
      ctx.fillText(glyph, x, y);
    }
  }
}
