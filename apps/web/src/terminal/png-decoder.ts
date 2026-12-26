/** A decoded image: straight (not premultiplied) RGBA, row by row. */
export interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Decodes a PNG; null if it is not one, or is too big to hold decoded. */
export type PngDecoder = (png: Uint8Array) => Promise<Rgba | null>;

/** Opaque pixels from WebCodecs. The fourth byte is padding, never alpha. */
interface Bgrx {
  readonly width: number;
  readonly height: number;
  readonly bgrx: Uint8Array;
}

export type TerminalPixels = Rgba | Bgrx;
export type TerminalDecoder = (png: Uint8Array) => Promise<TerminalPixels | null>;

/** The Ghostty engine keeps at most this many image bytes per terminal (ghostty/0005's default capacity). */
export const MAX_DECODED_BYTES = 32 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Ancillary chunks that change no pixel: text, a timestamp, the physical pixel size. */
const INERT_CHUNKS = new Set(["tEXt", "zTXt", "tIME", "pHYs"]);
const latin1 = new TextDecoder("latin1");

/** The width and height a PNG's header declares, or null if it is not a PNG. */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
  if (png.byteLength < 24 || PNG_SIGNATURE.some((byte, index) => png[index] !== byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Whether the PNG's samples are its pixels as they stand: one frame (no acTL) of 8-bit RGB with no alpha, no tRNS, no
 * color tagging (iCCP, sRGB, gAMA, cHRM, cICP...) and no orientation (eXIf). Any chunk not known to change nothing
 * rules it out, so a decoder that converts nothing gives exactly the bytes any other decoder gives.
 */
function plainRgb(png: Uint8Array): boolean {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let data = false;
  for (let at = PNG_SIGNATURE.length; at + 12 <= png.byteLength; at += 12 + view.getUint32(at)) {
    const type = latin1.decode(png.subarray(at + 4, at + 8));
    if (at === PNG_SIGNATURE.length) {
      // IHDR's 13 bytes: bit depth 8, color type 2 (RGB), compression 0, filter 0, interlace 0 or 1 (Adam7).
      const [depth, color, compression, filter, interlace] = png.subarray(at + 16, at + 21);
      const rgb8 =
        depth === 8 && color === 2 && compression === 0 && filter === 0 && (interlace === 0 || interlace === 1);
      if (type !== "IHDR" || view.getUint32(at) !== 13 || !rgb8) return false;
    } else if (type === "IEND") return data;
    else if (type === "IDAT") data = true;
    else if (!INERT_CHUNKS.has(type)) return false;
  }
  return false;
}

/** Copy the decoder's native packed pixels, without a second full-size color conversion. */
async function nativePixels(png: Uint8Array, width: number, height: number): Promise<TerminalPixels | null> {
  try {
    const decoder = new ImageDecoder({ type: "image/png", data: png, colorSpaceConversion: "none" });
    try {
      const { image } = await decoder.decode();
      try {
        if (image.format !== "BGRX" && image.format !== "RGBA") return null;
        const size = width * height * 4;
        if (image.displayWidth !== width || image.displayHeight !== height || image.allocationSize() !== size)
          return null;
        const bytes = new Uint8Array(size);
        const [plane] = await image.copyTo(bytes);
        if (plane?.offset !== 0 || plane.stride !== width * 4) return null;
        return image.format === "BGRX" ? { width, height, bgrx: bytes } : { width, height, rgba: bytes };
      } finally {
        image.close();
      }
    } finally {
      decoder.close();
    }
  } catch {
    // Whatever WebCodecs refuses, the canvas decodes as before.
    return null;
  }
}

export const terminalPngDecoder: TerminalDecoder = async (png) => {
  const size = pngSize(png);
  if (size === null || size.width * size.height * 4 > MAX_DECODED_BYTES) return null;
  if (typeof ImageDecoder !== "undefined" && plainRgb(png)) {
    const image = await nativePixels(png, size.width, size.height);
    if (image !== null) return image;
  }
  return browserPngDecoder(png);
};

/** Canvas readback preserves the original handling of alpha, color profiles and orientation. */
export const browserPngDecoder: PngDecoder = async (png) => {
  const size = pngSize(png);
  if (size === null || size.width * size.height * 4 > MAX_DECODED_BYTES) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    try {
      const { width, height } = bitmap;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (context === null) return null;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
};
