/**
 * Theme-native palette resolution for the terminal `Opening…` cipher cascade.
 *
 * Reads live `--term-bg`, `--term-fg`, `--term-color-2`, `--term-color-6`, and `--font-term` CSS custom
 * properties so dark and light terminal themes both look cohesive without hardcoded neon colors.
 */

export type Rgb = readonly [number, number, number];

export interface MatrixPalette {
  readonly bg: Rgb;
  readonly fg: Rgb;
  readonly accentA: Rgb;
  readonly accentB: Rgb;
  readonly fontFamily: string;
  readonly isLight: boolean;
}

const FALLBACK_DARK: MatrixPalette = {
  bg: [20, 21, 25],
  fg: [230, 227, 221],
  accentA: [94, 196, 134],
  accentB: [104, 184, 196],
  fontFamily: "monospace",
  isLight: false,
};

const FALLBACK_LIGHT: MatrixPalette = {
  bg: [251, 250, 247],
  fg: [42, 39, 35],
  accentA: [47, 122, 58],
  accentB: [18, 112, 122],
  fontFamily: "monospace",
  isLight: true,
};

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, or `rgb(...)` directly; returns null for other CSS syntaxes. */
export function parseCssRgb(raw: string): Rgb | null {
  const value = raw.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1];
  if (hex !== undefined) {
    if (hex.length === 3) {
      const r = Number.parseInt((hex[0] ?? "0").repeat(2), 16);
      const g = Number.parseInt((hex[1] ?? "0").repeat(2), 16);
      const b = Number.parseInt((hex[2] ?? "0").repeat(2), 16);
      return [r, g, b];
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value);
  if (rgb !== null) {
    const r = Math.round(Number(rgb[1]));
    const g = Math.round(Number(rgb[2]));
    const b = Math.round(Number(rgb[3]));
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return null;
}

function probeCssColor(css: string, doc: Document | null | undefined): Rgb | null {
  const parsed = parseCssRgb(css);
  if (parsed !== null || !css.trim() || doc === null || doc === undefined) return parsed;
  try {
    const probe = doc.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const ctx = probe.getContext("2d");
    if (ctx === null) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  } catch {
    return null;
  }
}

function linearChannel(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Resolves the live terminal theme colors from computed CSS variables on `element`. */
export function resolveMatrixPalette(element: Element | null): MatrixPalette {
  if (element === null || typeof globalThis.getComputedStyle !== "function") return FALLBACK_DARK;
  const style = globalThis.getComputedStyle(element);
  const doc = element.ownerDocument;
  const bg = probeCssColor(style.getPropertyValue("--term-bg"), doc);
  const isLight = bg !== null ? relativeLuminance(bg) >= 0.35 : false;
  const base = isLight ? FALLBACK_LIGHT : FALLBACK_DARK;
  const fg = probeCssColor(style.getPropertyValue("--term-fg"), doc) ?? base.fg;
  const accentA = probeCssColor(style.getPropertyValue("--term-color-2"), doc) ?? base.accentA;
  const accentB = probeCssColor(style.getPropertyValue("--term-color-6"), doc) ?? base.accentB;
  const rawFont = style.getPropertyValue("--font-term").trim();
  return {
    bg: bg ?? base.bg,
    fg,
    accentA,
    accentB,
    fontFamily: rawFont || base.fontFamily,
    isLight,
  };
}
