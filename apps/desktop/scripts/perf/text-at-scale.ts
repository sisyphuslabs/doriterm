/**
 * Text at each display scale (#3459 W2): with the text sample on screen (app-session.ts showSample), where the focused
 * terminal's cells and rows land in device pixels and which platform faces drew each sample line. On Windows those are
 * the DirectWrite faces Chromium picked, read back through CDP `CSS.getPlatformFontsForNode`.
 *
 * A cell or a row that is not a whole number of device pixels puts every glyph after it on a different sub-pixel
 * phase, so the same letter draws differently from column to column and rows blur at their edges. That is what the
 * grid at 125% and 175% (a device pixel of 0.8 and 0.571 CSS px) has to keep, and what `textProblems` gates.
 */
import type { Page } from "@playwright/test";

/** The sample lines app-session.ts prints, by a piece of text each one holds. */
export const SAMPLE_LINES = {
  latin: "The quick brown fox",
  styled: "INFO",
  wide: "\ud55c\uae00",
} as const;

export interface PlatformFont {
  readonly family: string;
  readonly postScriptName: string;
  readonly glyphs: number;
}

export interface TextAtScale {
  readonly devicePixelRatio: number;
  /** Every sample line is in the focused terminal's rows. */
  readonly sampleShown: boolean;
  readonly cellDevicePx: number;
  readonly rowDevicePx: number;
  /** The largest distance, in device pixels, from a row's top to the device pixel grid the first row's top sits on. */
  readonly rowTopOffGrid: number;
  readonly fonts: Readonly<Record<string, readonly PlatformFont[]>>;
}

/**
 * Chromium lays boxes out in LayoutUnits (1/64 CSS px), so an explicitly sized row truncates a native height that is no
 * whole LayoutUnit by under one: at most `devicePixelRatio / 64` of a device pixel. Anything past that is off the grid.
 */
const tolerance = (devicePixelRatio: number): number => devicePixelRatio / 64 + 1e-6;

const offWhole = (value: number): number => Math.abs(value - Math.round(value));

/** What keeps text at this scale from drawing on the device pixel grid; empty when nothing does. */
export function textProblems(text: TextAtScale): string[] {
  const problems: string[] = [];
  const near = tolerance(text.devicePixelRatio);
  if (!text.sampleShown) problems.push("the text sample is not on screen");
  if (!(text.cellDevicePx > 0) || offWhole(text.cellDevicePx) > near) {
    problems.push(`a cell is ${text.cellDevicePx} device px, not a whole number`);
  }
  if (!(text.rowDevicePx > 0) || offWhole(text.rowDevicePx) > near) {
    problems.push(`a row is ${text.rowDevicePx} device px, not a whole number`);
  }
  if (text.rowTopOffGrid > near) problems.push(`a row starts ${text.rowTopOffGrid} device px off the grid`);
  return problems;
}

function isFont(value: unknown): value is PlatformFont {
  return (
    typeof value === "object" &&
    value !== null &&
    "family" in value &&
    typeof value.family === "string" &&
    "postScriptName" in value &&
    typeof value.postScriptName === "string" &&
    "glyphs" in value &&
    typeof value.glyphs === "number" &&
    Number.isSafeInteger(value.glyphs) &&
    value.glyphs >= 0
  );
}

function isText(value: unknown): value is TextAtScale {
  if (typeof value !== "object" || value === null) return false;
  return (
    "sampleShown" in value &&
    typeof value.sampleShown === "boolean" &&
    "devicePixelRatio" in value &&
    Number.isFinite(value.devicePixelRatio) &&
    "cellDevicePx" in value &&
    Number.isFinite(value.cellDevicePx) &&
    "rowDevicePx" in value &&
    Number.isFinite(value.rowDevicePx) &&
    "rowTopOffGrid" in value &&
    Number.isFinite(value.rowTopOffGrid) &&
    "fonts" in value &&
    typeof value.fonts === "object" &&
    value.fonts !== null &&
    !Array.isArray(value.fonts) &&
    Object.values(value.fonts).every((list: unknown) => Array.isArray(list) && list.every(isFont))
  );
}

/** One report line per launch: the grid in device pixels, the faces that drew each sample line, and the problems. */
export function textLine(record: Readonly<Record<string, unknown>>): string {
  const text = record["text"];
  if (!isText(text)) throw new Error("Invalid text measurement");
  const faces = Object.entries(text.fonts)
    .map(([mark, fonts]) => `${mark}: ${fonts.map((font) => `${font.family} (${font.glyphs})`).join(", ")}`)
    .join("; ");
  const problems = textProblems(text);
  return [
    `- text ${String(record["label"])} r${String(record["round"])}: cell ${text.cellDevicePx.toFixed(3)} / row`,
    `${text.rowDevicePx.toFixed(3)} device px, rows off grid by ${text.rowTopOffGrid.toFixed(4)};`,
    `${faces === "" ? "no sample faces" : faces}; ${problems.length === 0 ? "on the grid" : problems.join("; ")}`,
  ].join(" ");
}

async function fontsOf(page: Page, marks: readonly string[]): Promise<Record<string, PlatformFont[]>> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const fonts: Record<string, PlatformFont[]> = {};
    for (const mark of marks) {
      // oxlint-disable-next-line no-await-in-loop -- one CDP session, one request at a time
      const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
        nodeId: root.nodeId,
        selector: `[data-text-at-scale="${mark}"], [data-text-at-scale="${mark}"] *`,
      });
      const merged = new Map<string, PlatformFont>();
      for (const nodeId of nodeIds) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        const reply = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
        for (const font of reply.fonts) {
          const seen = merged.get(font.postScriptName);
          merged.set(font.postScriptName, {
            family: font.familyName,
            postScriptName: font.postScriptName,
            glyphs: (seen?.glyphs ?? 0) + font.glyphCount,
          });
        }
      }
      fonts[mark] = [...merged.values()].toSorted((a, b) => b.glyphs - a.glyphs);
    }
    return fonts;
  } finally {
    await cdp.detach();
  }
}

/** Reads the focused terminal once the sample is on screen. */
export async function textAtScale(page: Page): Promise<TextAtScale> {
  const read = await page.evaluate((lines) => {
    const terminal = document.querySelector<HTMLElement>("[data-focused='true'] [data-terminal]");
    const rows = Array.from(terminal?.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)") ?? []);
    const marked: string[] = [];
    for (const [mark, piece] of Object.entries(lines)) {
      const row = rows.find((candidate) => (candidate.textContent ?? "").includes(piece));
      if (row === undefined) continue;
      row.dataset["textAtScale"] = mark;
      marked.push(mark);
    }
    const ratio = window.devicePixelRatio;
    const first = rows[0]?.getBoundingClientRect();
    let rowTopOffGrid = 0;
    for (const row of rows) {
      const offset = (row.getBoundingClientRect().top - (first?.top ?? 0)) * ratio;
      rowTopOffGrid = Math.max(rowTopOffGrid, Math.abs(offset - Math.round(offset)));
    }
    const cell = terminal === null ? 0 : parseFloat(getComputedStyle(terminal).getPropertyValue("--term-cell-width"));
    return {
      devicePixelRatio: ratio,
      sampleShown: marked.length === Object.keys(lines).length,
      cellDevicePx: cell * ratio,
      rowDevicePx: (first?.height ?? 0) * ratio,
      rowTopOffGrid,
      marked,
    };
  }, SAMPLE_LINES);
  const { marked, ...geometry } = read;
  return { ...geometry, fonts: await fontsOf(page, marked) };
}
