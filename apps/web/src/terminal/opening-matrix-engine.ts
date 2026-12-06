/**
 * Pure simulation and 2D canvas renderer for the terminal `Opening…` cipher cascade.
 */
import { mixRgb, type MatrixPalette } from "./opening-matrix-palette.ts";

export {
  parseCssRgb,
  relativeLuminance,
  resolveMatrixPalette,
  type MatrixPalette,
  type Rgb,
} from "./opening-matrix-palette.ts";

export interface MatrixColumn {
  active: boolean;
  head: number;
  readonly speed: number;
  readonly trail: number;
  readonly depth: number;
  readonly accent: 0 | 1 | 2;
  cooldown: number;
  readonly cells: Uint8Array;
}

export interface MatrixState {
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly columns: MatrixColumn[];
  readonly nextRandom: () => number;
}

export const MATRIX_COL_PITCH = 14;
export const MATRIX_ROW_PITCH = 18;
export const MATRIX_FONT_SIZE = 12;

/** Natural cadence (~25 fps) and Snappy cadence (~31 fps) for crisp terminal glyph steps. */
export const MATRIX_STEP_MS = { natural: 40, snappy: 32 } as const;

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

function makeColumn(rows: number, colIndex: number, cols: number, nextRandom: () => number): MatrixColumn {
  const depth = 0.28 + nextRandom() * 0.72;
  const trail = Math.max(5, Math.round(6 + depth * 9 + nextRandom() * 2));
  const speed = 0.45 + depth * 0.78;
  const roll = nextRandom();
  const accent: 0 | 1 | 2 = roll < 0.14 ? 1 : roll < 0.24 ? 2 : 0;
  const cells = new Uint8Array(Math.max(1, rows));
  for (let i = 0; i < cells.length; i += 1) cells[i] = randomGlyphIndex(nextRandom);
  // Pre-warm ~82% of columns with a subtle diagonal wave so frame 1 already feels alive as it fades in.
  const active = nextRandom() < 0.82;
  const wave = cols > 1 ? (colIndex / cols) * 0.35 : 0;
  const head = active ? ((nextRandom() + wave) % 1) * (rows + trail * 0.6) - trail * 0.5 : -1;
  const cooldown = active ? 0 : Math.floor(2 + nextRandom() * 8);
  return { active, head, speed, trail, depth, accent, cooldown, cells };
}

/** Creates an initial column grid sized to `(width, height)` with pre-warmed staggered drops. */
export function createMatrixState(width: number, height: number, seed = 0x51a7c0de): MatrixState {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const cols = Math.max(1, Math.floor(safeW / MATRIX_COL_PITCH));
  const rows = Math.max(1, Math.ceil(safeH / MATRIX_ROW_PITCH));
  const offsetX = (safeW - cols * MATRIX_COL_PITCH) / 2 + MATRIX_COL_PITCH / 2;
  const offsetY = 4;
  const nextRandom = createMatrixRng(seed);
  const columns: MatrixColumn[] = [];
  for (let c = 0; c < cols; c += 1) columns.push(makeColumn(rows, c, cols, nextRandom));
  return { width: safeW, height: safeH, cols, rows, offsetX, offsetY, columns, nextRandom };
}

/** Advances every column by one discrete cadence step, mutating glyphs in place with zero allocations. */
export function stepMatrix(state: MatrixState): void {
  const { rows, columns, nextRandom } = state;
  for (const col of columns) {
    if (!col.active) {
      col.cooldown -= 1;
      if (col.cooldown <= 0) {
        col.active = true;
        col.head = -1 - nextRandom() * 3;
      }
      continue;
    }
    const prevRow = Math.floor(col.head);
    col.head += col.speed;
    const nextRow = Math.floor(col.head);
    if (nextRow > prevRow) {
      for (let r = Math.max(0, prevRow + 1); r <= Math.min(rows - 1, nextRow); r += 1) {
        col.cells[r] = randomGlyphIndex(nextRandom);
      }
    }
    // Live cipher shimmer: ~7% of visible trail cells decrypt to a fresh glyph each step.
    const trailStart = Math.max(0, nextRow - col.trail);
    const trailEnd = Math.min(rows - 1, nextRow);
    for (let r = trailStart; r <= trailEnd; r += 1) {
      if (nextRandom() < 0.07) col.cells[r] = randomGlyphIndex(nextRandom);
    }
    if (col.head - col.trail > rows + 1) {
      col.active = false;
      col.cooldown = Math.floor(2 + nextRandom() * 9);
    }
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Draws the current cascade frame onto `ctx`, clearing first and keeping a soft halo around the center pill. */
export function drawMatrixFrame(ctx: CanvasRenderingContext2D, state: MatrixState, palette: MatrixPalette): void {
  const { width, height, rows, offsetX, offsetY, columns } = state;
  ctx.clearRect(0, 0, width, height);
  ctx.font = `500 ${MATRIX_FONT_SIZE}px ${palette.fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  const cx = width / 2;
  const cy = height / 2;
  const haloRx = Math.max(92, Math.min(132, width * 0.34));
  const haloRy = 44;
  const edgeBand = Math.max(24, height * 0.13);

  const headCap = palette.isLight ? 0.72 : 0.88;
  const trailCap = palette.isLight ? 0.38 : 0.44;
  const tintA = mixRgb(palette.fg, palette.accentA, palette.isLight ? 0.32 : 0.38);
  const tintB = mixRgb(palette.fg, palette.accentB, palette.isLight ? 0.32 : 0.38);

  for (let c = 0; c < columns.length; c += 1) {
    const col = columns[c];
    if (col === undefined || !col.active) continue;
    const headRow = Math.floor(col.head);
    const startRow = Math.max(0, headRow - col.trail);
    const endRow = Math.min(rows - 1, headRow);
    if (startRow > endRow) continue;

    const x = offsetX + c * MATRIX_COL_PITCH;
    const headRgb = col.accent === 1 ? tintA : col.accent === 2 ? tintB : palette.fg;

    for (let r = startRow; r <= endRow; r += 1) {
      const y = offsetY + r * MATRIX_ROW_PITCH;
      const dist = headRow - r;
      const isHead = dist === 0;
      const depthScale = 0.48 + col.depth * 0.52;
      const baseAlpha = isHead
        ? headCap * depthScale
        : trailCap * depthScale * Math.pow(1 - dist / (col.trail + 1), 1.75);

      const topFade = smoothstep(0, edgeBand, y);
      const bottomFade = smoothstep(0, edgeBand, height - (y + MATRIX_ROW_PITCH));
      const dx = (x - cx) / haloRx;
      const dy = (y + MATRIX_ROW_PITCH * 0.5 - cy) / haloRy;
      const pillHalo = 0.16 + 0.84 * smoothstep(0.65, 1.45, Math.hypot(dx, dy));

      const alpha = baseAlpha * topFade * bottomFade * pillHalo;
      if (alpha < 0.015) continue;

      const rgb = isHead || dist === 1 ? headRgb : palette.fg;
      ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})`;
      ctx.fillText(MATRIX_GLYPHS[col.cells[r] ?? 0] ?? "0", x, y);
    }
  }
}
