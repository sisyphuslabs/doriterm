import { MAX_DECODED_BYTES, type TerminalPixels } from "./png-decoder.ts";

export const ESC = 0x1b;
export const APC_INTRODUCER = "_".charCodeAt(0);
const GRAPHICS = "G".charCodeAt(0);
export const ST_FINAL = "\\".charCodeAt(0);
export const SEMICOLON = ";".charCodeAt(0);
export const CAN = 0x18;
export const SUB = 0x1a;
export const INTRODUCER = Uint8Array.of(ESC, APC_INTRODUCER, GRAPHICS);

/** A PNG (inflated, if it came compressed) is never bigger than the pixels it may decode to. */
export const MAX_PNG_BYTES = MAX_DECODED_BYTES;

/** The base64 payload of a PNG of MAX_PNG_BYTES, over all its chunks. */
export const MAX_PAYLOAD_BYTES = Math.ceil(MAX_PNG_BYTES / 3) * 4;

/** A graphics command's keys are a few dozen bytes; one whose keys run on is not read. */
export const MAX_CONTROL_BYTES = 4096;

/** Base64 characters per re-sent chunk, a multiple of 4 as the Kitty protocol asks. */
const CHUNK_CHARS = 4096;

/** A key handed straight to the engine: one ASCII letter, its value a letter or a 32-bit integer, nothing else. */
const PLAIN_KEY = /^[A-Za-z]=(?:[A-Za-z]|-?\d{1,10})$/;

/** Actions the engine takes straight: a transmission, displayed or not; a query or animation frame goes as base64. */
const DIRECT_ACTIONS = new Set(["t", "T"]);

export const latin1 = new TextDecoder("latin1");
export const ascii = new TextEncoder();
export const NOTHING = new Uint8Array(0);

/** Bound every search to the current chunk, even if a single write contains many images. */
export function payloadEnd(data: Uint8Array, from: number): number {
  const escape = data.indexOf(ESC, from);
  const end = escape < 0 ? data.length : escape;
  const chunk = data.subarray(from, end);
  const cancel = chunk.indexOf(CAN);
  const substitute = chunk.indexOf(SUB);
  return Math.min(cancel < 0 ? end : from + cancel, substitute < 0 ? end : from + substitute);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1 && parts[0] !== undefined) return parts[0];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/** Base64 read as atob reads it (white space skipped, padding optional), natively where the engine has it. */
export function fromBase64(text: string): Uint8Array | null {
  try {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text);
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function toBase64Chunks(bytes: Uint8Array): string[] {
  const chunks: string[] = [];
  const step = (CHUNK_CHARS / 4) * 3;
  for (let at = 0; at < bytes.byteLength; at += step) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(at, at + step))));
  }
  return chunks.length > 0 ? chunks : [""];
}

/** Inflates zlib data, giving up (null) once the output would pass `cap` bytes: a small bomb never grows big. */
export async function inflateCapped(bytes: Uint8Array, cap: number): Promise<Uint8Array | null> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const parts: Uint8Array[] = [];
  const read = async (size: number): Promise<Uint8Array | null> => {
    const { done, value } = await reader.read();
    if (done) return concat(parts);
    if (size + value.byteLength > cap) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
    return read(size + value.byteLength);
  };
  try {
    return await read(0);
  } catch {
    return null;
  }
}

export type Keys = Map<string, string>;

export function parseKeys(control: string): Keys {
  const keys: Keys = new Map();
  for (const pair of control.split(",")) {
    const equals = pair.indexOf("=");
    if (equals > 0) keys.set(pair.slice(0, equals), pair.slice(equals + 1));
  }
  return keys;
}

/** A command carrying image data the Ghostty engine cannot read: a PNG (f=100) sent directly (t=d). */
export function carriesPng(keys: Keys): boolean {
  const action = keys.get("a") ?? "t";
  return keys.get("f") === "100" && (keys.get("t") ?? "d") === "d" && ["T", "t", "q", "f"].includes(action);
}

/** A continuation chunk carries only `m` (and `q`). */
export function isContinuation(keys: Keys): boolean {
  return [...keys.keys()].every((key) => key === "m" || key === "q");
}

export const command = (control: string, payload: string): string => `\u001b_G${control};${payload}\u001b\\`;

/** The keys of the PNG's command as raw RGBA (f=32) of the decoded size: its first chunk's, with no m or o. */
function rgbaKeys(keys: Keys, image: TerminalPixels): Keys {
  const first = new Map(keys);
  first.delete("m");
  first.delete("o");
  first.set("f", "32");
  first.set("s", String(image.width));
  first.set("v", String(image.height));
  return first;
}

/**
 * The RGBA command as one header with no payload, for the engine to take with the pixels: only for a transmission whose
 * keys are all plain and whose pixels fill the size it declares.
 */
export function directHeader(keys: Keys, image: TerminalPixels): Uint8Array | null {
  const first = rgbaKeys(keys, image);
  const pairs = [...first].map(([key, value]) => `${key}=${value}`);
  const bytes = ("bgrx" in image ? image.bgrx : image.rgba).byteLength;
  const whole = bytes > 0 && bytes <= MAX_DECODED_BYTES && bytes === image.width * image.height * 4;
  if (!whole || !DIRECT_ACTIONS.has(first.get("a") ?? "t") || !pairs.every((pair) => PLAIN_KEY.test(pair))) return null;
  return ascii.encode(`\u001b_G${pairs.join(",")}\u001b\\`);
}

/** The same command as raw RGBA (f=32) of the decoded size, re-sent in protocol-sized chunks. */
export function rgbaCommand(keys: Keys, image: TerminalPixels): Uint8Array {
  const first = rgbaKeys(keys, image);
  const quiet = keys.get("q");
  const chunks = toBase64Chunks(wirePixels(image));
  const control = (index: number): string => {
    const more = index < chunks.length - 1 ? "1" : "0";
    if (index === 0) {
      const all = [...first.entries(), ...(chunks.length > 1 ? [["m", more]] : [])];
      return all.map(([key, value]) => `${key}=${value}`).join(",");
    }
    return quiet === undefined ? `m=${more}` : `m=${more},q=${quiet}`;
  };
  return ascii.encode(chunks.map((payload, index) => command(control(index), payload)).join(""));
}

/** A query, animation frame or older core still needs actual RGBA on the wire. */
function wirePixels(image: TerminalPixels): Uint8Array {
  if ("rgba" in image) return image.rgba;
  const { bgrx } = image;
  const rgba = bgrx.slice();
  for (let at = 0; at < rgba.length; at += 4) {
    rgba[at] = bgrx[at + 2] ?? 0;
    rgba[at + 2] = bgrx[at] ?? 0;
    rgba[at + 3] = 255;
  }
  return rgba;
}
