import { contrast, hex, type Rgb } from "./color.ts";
import { AA_TEXT, ensureContrast } from "./guard.ts";

type Oklch = readonly [l: number, c: number, h: number];

const channel = (rgb: Rgb, shift: number): number => ((rgb >> shift) & 0xff) / 255;
const toLinear = (c: number): number => (c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number => (c <= 0.003_130_8 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklch(rgb: Rgb): Oklch {
  const [r, g, b] = [16, 8, 0].map((shift) => toLinear(channel(rgb, shift))) as [number, number, number];
  const l = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
  const m = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
  const s = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
  const a = 1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s;
  const bb = 0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s;
  return [0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

/** Linear sRGB of an OKLCH colour, unclamped: a channel outside [0, 1] means the colour is outside sRGB. */
function linearRgb([lightness, chroma, hue]: Oklch): readonly [number, number, number] {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3;
  const m = (lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3;
  const s = (lightness - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3;
  return [
    4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s,
    -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s,
    -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s,
  ];
}

const inGamut = (color: Oklch): boolean => linearRgb(color).every((c) => c >= -1e-4 && c <= 1 + 1e-4);

function toRgb(color: Oklch): Rgb {
  const [r, g, b] = linearRgb(color).map((c) => Math.round(toGamma(Math.min(1, Math.max(0, c))) * 255));
  return ((r ?? 0) << 16) | ((g ?? 0) << 8) | (b ?? 0);
}

/** The most chroma a hue takes at this lightness inside sRGB. */
function gamutEdge(lightness: number, hue: number): number {
  let inside = 0;
  let outside = 0.4;
  for (let step = 0; step < 24; step += 1) {
    const middle = (inside + outside) / 2;
    if (inGamut([lightness, middle, hue])) inside = middle;
    else outside = middle;
  }
  return inside;
}

const CHROMA_STEP = 0.004;

/**
 * A terminal colour made vivid enough to tell one token kind from another at a glance (#3195): the same lightness and
 * hue, its chroma raised by `factor` up to `ceiling` and never past the edge of sRGB, then lowered until it reads at
 * AA on `background`. A colour that does not reach AA even unboosted is moved toward `ink`, as every theme text is.
 */
export function codeColor(base: Rgb, background: Rgb, ink: Rgb, factor: number, ceiling: number): string {
  const [lightness, chroma, hue] = oklch(base);
  const wanted = Math.min(chroma * factor, Math.max(chroma, ceiling), gamutEdge(lightness, hue));
  for (let c = Math.max(wanted, chroma); c >= chroma; c -= CHROMA_STEP) {
    const candidate = toRgb([lightness, c, hue]);
    if (contrast(candidate, background) >= AA_TEXT) return hex(candidate);
  }
  return ensureContrast(hex(base), [background], AA_TEXT, ink);
}

/** Which ANSI colour each code token kind takes, and how far its chroma may rise. */
const TOKENS = {
  keyword: { ansi: 4, factor: 1.9, ceiling: 0.2 },
  string: { ansi: 3, factor: 1.6, ceiling: 0.19 },
  constant: { ansi: 6, factor: 1.9, ceiling: 0.17 },
  function: { ansi: 5, factor: 2.2, ceiling: 0.2 },
  inserted: { ansi: 2, factor: 1.8, ceiling: 0.19 },
  deleted: { ansi: 1, factor: 1.6, ceiling: 0.2 },
} as const;

/** `--term-code-*`: the code view's token colours from a theme's ANSI colours, each at AA on its terminal background. */
export function codeVariables(ansi: readonly string[], background: Rgb, ink: Rgb): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, token] of Object.entries(TOKENS)) {
    const base = Number.parseInt((ansi[token.ansi] ?? hex(ink)).slice(1, 7), 16);
    vars[`term-code-${name}`] = codeColor(base, background, ink, token.factor, token.ceiling);
  }
  return vars;
}
