/**
 * pdf.js's standard fonts (Liberation and Foxit, for the 14 PDF base fonts a file names without embedding them), served
 * from the bundle. Without them a page is drawn in a system substitute while its text widths follow the base font's
 * metrics, so the two disagree and a find highlight cannot hug the glyphs. Vite renames the files, so pdf.js asks this
 * factory for a file by name instead of reading a folder URL.
 */
const FONTS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", {
      query: "?url",
      import: "default",
      eager: true,
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
);

/** The placeholder base pdf.js needs to ask for standard fonts at all; `BundledFonts` answers by file name. */
export const STANDARD_FONTS = "bundled:/";

export class BundledFonts {
  async fetch({ filename }: { readonly kind: string; readonly filename: string }): Promise<Uint8Array> {
    const url = FONTS[filename];
    if (url === undefined) throw new Error(`pdf.js asked for ${filename}, which is not bundled`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${filename}: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}
