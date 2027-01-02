import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { browserPngDecoder, type Rgba, terminalPngDecoder } from "./png-decoder.ts";
import { type DirectRgba } from "./kitty-output.ts";
import { KittyPngTranscoder } from "./kitty-png.ts";
import type { TerminalDecoder, TerminalPixels } from "./png-decoder.ts";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const RED: Rgba = { width: 1, height: 1, rgba: Uint8Array.from([255, 0, 0, 255]) };
/** Red as WebCodecs holds opaque pixels: blue, green, red, then a padding byte that is not alpha. */
const BGRX = Uint8Array.from([0, 0, 255, 0]);
const RED_BGRX: TerminalPixels = { width: 1, height: 1, bgrx: BGRX };
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");
const apc = (control: string, payload = ""): string => `\u001b_G${control};${payload}\u001b\\`;
const header = (control: string): string => `\u001b_G${control}\u001b\\`;
const handBack: DirectRgba = (head) => head;

interface HandOver {
  readonly header: string;
  readonly pixels: Uint8Array;
  readonly format: string;
  readonly after: number;
  readonly answer: Uint8Array | null;
}
/** Feeds `input` and a closing "|" through a transcoder; resolves once the "|" is out, with every write and hand-over. */
async function run(input: string, decode: TerminalDecoder, answer?: DirectRgba) {
  const writes: Uint8Array[] = [];
  const handed: HandOver[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const transcoder = new KittyPngTranscoder(
    (bytes) => {
      writes.push(bytes);
      if (latin1(bytes).endsWith("|")) resolve();
    },
    decode,
    answer &&
      ((head, pixels, format) => {
        const bytes = answer(head, pixels, format);
        handed.push({ header: latin1(head), pixels, format, after: writes.length, answer: bytes });
        return bytes;
      }),
  );
  transcoder.push(`${input}|`);
  await promise;
  return { text: writes.map(latin1).join(""), writes, handed };
}

function atobBytes(text: string): number[] | null {
  try {
    return Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type: string, data: Uint8Array = new Uint8Array(0)): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  out.set(body, 4);
  out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4);
  return out;
}
/** A 2x2 PNG of this bit depth and color type, with `extra` chunks before its pixels. */
function png(depth: number, color: number, extra: readonly Buffer[] = []): Uint8Array {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr.set([depth, color, 0, 0, 0], 8);
  const pixels = chunk("IDAT", deflateSync(Buffer.alloc(14)));
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), ...extra, pixels, chunk("IEND")]);
}

type Answers = Partial<Pick<VideoFrame, "format" | "displayWidth" | "displayHeight">> & {
  readonly fails?: boolean;
  readonly size?: number;
  readonly plane?: PlaneLayout;
};
/** Bun has neither ImageDecoder nor createImageBitmap: stand-ins that record their use, the canvas always failing. */
function browser(answersFor: (data: ImageBufferSource) => Answers) {
  const used = {
    inits: new Array<ImageDecoderInit>(),
    copies: new Array<VideoFrameCopyToOptions | undefined>(),
    canvases: 0,
    closed: 0,
  };
  const close = () => {
    used.closed += 1;
  };
  class Decoder {
    readonly #answers: Answers;
    constructor(init: ImageDecoderInit) {
      used.inits.push(init);
      this.#answers = answersFor(init.data);
    }
    async decode() {
      const { fails, format = "BGRX", displayWidth = 2, displayHeight = 2, size = 16 } = this.#answers;
      const { plane = { offset: 0, stride: 8 } } = this.#answers;
      if (fails === true) throw new DOMException("refused", "EncodingError");
      const image: Pick<
        VideoFrame,
        "format" | "displayWidth" | "displayHeight" | "allocationSize" | "copyTo" | "close"
      > = {
        format,
        displayWidth,
        displayHeight,
        allocationSize: () => size,
        copyTo: async (destination, options) => {
          used.copies.push(options);
          if (destination instanceof Uint8Array) destination.fill(9);
          return [plane];
        },
        close,
      };
      return { complete: true, image };
    }
    close() {
      close();
    }
  }
  Reflect.set(globalThis, "ImageDecoder", Decoder);
  Reflect.set(globalThis, "createImageBitmap", async () => {
    used.canvases += 1;
    throw new DOMException("no canvas here", "InvalidStateError");
  });
  return used;
}
const GLOBALS = ["ImageDecoder", "createImageBitmap"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
afterEach(() => {
  mock.restore();
  for (const [name, own] of GLOBALS) {
    if (own === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, own);
  }
});

describe("decoded Kitty PNG pixels go to the engine with no base64 round trip", () => {
  test("CAN or SUB before the terminator cancels just that image, even inside a long payload", async () => {
    const next = apc("a=T,f=100,i=2", b64(PNG));
    const interrupted = `\u001b_Ga=T,f=100,i=1;${"A".repeat(4096)}`;
    const results = await Promise.all(
      ["\x18x\x1ay", "\x1ay\x18x"].map((tail) => run(interrupted + tail + next, async () => RED, handBack)),
    );
    const shown = header("a=T,f=32,i=2,s=1,v=1");
    expect(results.map(({ text }) => text)).toEqual([`\x18x\x1ay${shown}|`, `\x1ay\x18x${shown}|`]);
  });

  test("pixels are handed over with their format under one payload-free header, the answer written in place", async () => {
    const input = `before ${apc("a=T,f=100,i=7,q=2", b64(PNG))} after`;
    const runs = await Promise.all([RED, RED_BGRX].map((image) => run(input, async () => image, handBack)));
    const head = header("a=T,f=32,i=7,q=2,s=1,v=1");
    expect(runs.map(({ text, handed }) => [text, handed.map((each) => [each.header, each.format])])).toEqual([
      [`before ${head} after|`, [[head, "RGBA"]]],
      [`before ${head} after|`, [[head, "BGRX"]]],
    ]);
    expect(runs.map(({ handed }) => handed[0]?.pixels)).toEqual([RED.rgba, BGRX]);
    // The engine pairs the pixels with the very array it answered, so that one is written, not a copy.
    expect(runs.map(({ writes, handed }) => writes[1] === handed[0]?.answer)).toEqual([true, true]);
  });

  test("a chunked, compressed PNG is handed over once whole, with neither m nor o in its header", async () => {
    const payload = b64(deflateSync(PNG));
    const chunks = [apc("a=t,f=100,i=3,o=z,m=1", payload.slice(0, 8)), apc("m=1", payload.slice(8, 16))];
    const seen: Uint8Array[] = [];
    const decode = async (image: Uint8Array) => (seen.push(image), RED);
    const { handed } = await run([...chunks, apc("m=0", payload.slice(16))].join(""), decode, handBack);
    expect(handed.map((each) => each.header)).toEqual([header("a=t,f=32,i=3,s=1,v=1")]);
    expect(seen.map((image) => Array.from(image))).toEqual([Array.from(PNG)]);
  });

  test("a transmission is handed over however it says so: a=t, a=T, or no a at all", async () => {
    const controls = ["a=t,f=100", "a=T,f=100,i=2", "f=100,i=3"];
    const runs = await Promise.all(controls.map((control) => run(apc(control, b64(PNG)), async () => RED, handBack)));
    expect(runs.map(({ handed }) => handed.map((each) => each.header))).toEqual(
      controls.map((control) => [header(`${control.replace("f=100", "f=32")},s=1,v=1`)]),
    );
  });

  test("what the engine would not take straight goes as base64, byte for byte as with no engine at all", async () => {
    const short: Rgba = { width: 2, height: 2, rgba: RED.rgba };
    const cases: readonly {
      why: string;
      control: string;
      image?: TerminalPixels;
      answer?: DirectRgba;
      handed: number;
    }[] = [
      { why: "a query", control: "a=q,f=100,i=7", handed: 0 },
      { why: "an animation frame", control: "a=f,f=100,i=7,r=2", handed: 0 },
      { why: "a query of BGRX pixels", control: "a=q,f=100,i=7", image: RED_BGRX, handed: 0 },
      { why: "a control byte in a value", control: "a=T,f=100,i=7\u0007", handed: 0 },
      { why: "a key of two letters", control: "a=T,f=100,ab=1", handed: 0 },
      { why: "a value past 32 bits", control: "a=T,f=100,i=12345678901", handed: 0 },
      { why: "an empty value", control: "a=T,f=100,i=", handed: 0 },
      { why: "a value past ASCII", control: "a=T,f=100,i=\u00e9", handed: 0 },
      { why: "pixels short of their size", control: "a=T,f=100", image: short, handed: 0 },
      { why: "an engine that declines", control: "a=T,f=100,i=7", answer: () => null, handed: 1 },
      { why: "declined BGRX pixels", control: "a=T,f=100", image: RED_BGRX, answer: () => null, handed: 1 },
    ];
    const outcomes = await Promise.all(
      cases.map(async ({ why, control, image = RED, answer = handBack, handed }) => {
        const input = apc(control, b64(PNG));
        const [direct, plain] = await Promise.all([
          run(input, async () => image, answer),
          run(input, async () => image),
        ]);
        return [
          { why, text: direct.text, handed: direct.handed.length },
          { why, text: plain.text, handed },
        ];
      }),
    );
    expect(outcomes.map(([actual]) => actual)).toEqual(outcomes.map(([, expected]) => expected));
  });

  test("BGRX pixels sent as base64 go as RGBA: red and blue swapped back, the padding byte made opaque", async () => {
    const { text } = await run(apc("a=q,f=100,i=7", b64(PNG)), async () => RED_BGRX);
    expect(text).toBe(`${apc("a=q,f=32,i=7,s=1,v=1", b64(RED.rgba))}|`);
  });

  test("a PNG decoded behind one still decoding is handed over only as its turn to be written comes", async () => {
    const gate = Promise.withResolvers<void>();
    let decodes = 0;
    const decode = async () => ((decodes += 1) === 1 ? gate.promise.then(() => RED) : RED);
    const running = run(`a${apc("a=T,f=100,i=1", b64(PNG))}${apc("a=T,f=100,i=2", b64(PNG))}z`, decode, handBack);
    gate.resolve();
    const { writes, handed } = await running;
    const [first, second] = [header("a=T,f=32,i=1,s=1,v=1"), header("a=T,f=32,i=2,s=1,v=1")];
    expect(handed.map((each) => [each.header, each.after])).toEqual([
      [first, 1],
      [second, 2],
    ]);
    expect(writes.map(latin1)).toEqual(["a", first, second, "z|"]);
  });

  test("a reset drops a PNG still decoding before the engine ever sees it", async () => {
    const gate = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const [handed, writes]: [string[], string[]] = [[], []];
    const transcoder = new KittyPngTranscoder(
      (bytes) => (writes.push(latin1(bytes)), latin1(bytes).endsWith("|") && done.resolve()),
      () => gate.promise.then(() => RED),
      (head) => (handed.push(latin1(head)), head),
    );
    transcoder.push(apc("a=T,f=100,i=1", b64(PNG)));
    transcoder.reset();
    transcoder.push(`${apc("a=T,f=100,i=2", b64(PNG))}|`);
    // Both decodes wait on the gate, so the stale one is over before the fresh one is written.
    gate.resolve();
    await done.promise;
    expect(handed).toEqual([header("a=T,f=32,i=2,s=1,v=1")]);
    expect(writes.join("")).toBe(`${header("a=T,f=32,i=2,s=1,v=1")}|`);
  });

  test("base64 is read exactly as atob reads it, with Uint8Array.fromBase64 and without it", async () => {
    const payloads = ["QUJD", "QUI=", "QUI", "QQ", "QR", "QU JD\nRA==", "Q\tU\rJ\fD", "", "QUJD*", "QU-_", "Q", "QQ="];
    payloads.push("QQ===", "QQ==QQ", "QQ\u000b==");
    const decodedAll = () =>
      Promise.all(
        payloads.map(async (payload) => {
          const decoded: number[][] = [];
          await run(apc("a=T,f=100", payload), async (image) => (decoded.push(Array.from(image)), null));
          return decoded[0] ?? null;
        }),
      );
    const expected = payloads.map(atobBytes);
    const native = spyOn(Uint8Array, "fromBase64");
    expect(await decodedAll()).toEqual(expected);
    expect(native).toHaveBeenCalledTimes(payloads.length);
    native.mockRestore();
    const own = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
    Reflect.deleteProperty(Uint8Array, "fromBase64");
    try {
      expect(await decodedAll()).toEqual(expected);
    } finally {
      if (own !== undefined) Object.defineProperty(Uint8Array, "fromBase64", own);
    }
  });
});

describe("terminalPngDecoder takes a plain RGB PNG from WebCodecs as it is held, any other from the canvas", () => {
  test("plain 8-bit RGB is copied out natively, BGRX or RGBA, at full size and converting nothing", async () => {
    const inert = [
      chunk("tEXt", Buffer.from("Comment\0hi")),
      chunk("pHYs", Buffer.alloc(9)),
      chunk("tIME", Buffer.alloc(7)),
    ];
    const [bgrx, rgba] = [png(8, 2, inert), png(8, 2)];
    const used = browser((data) => ({ format: data === rgba ? "RGBA" : "BGRX" }));
    const filled = new Uint8Array(16).fill(9);
    expect(await Promise.all([terminalPngDecoder(bgrx), terminalPngDecoder(rgba)])).toEqual([
      { width: 2, height: 2, bgrx: filled },
      { width: 2, height: 2, rgba: filled },
    ]);
    expect(used.inits).toEqual([bgrx, rgba].map((data) => ({ type: "image/png", data, colorSpaceConversion: "none" })));
    expect(used).toMatchObject({ copies: [undefined, undefined], canvases: 0, closed: 4 });
  });

  test("a PNG WebCodecs could draw differently, or not hand over packed and whole, goes to the canvas", async () => {
    const tagged = ["tRNS", "gAMA", "sRGB", "iCCP", "cHRM", "cICP", "eXIf", "acTL", "vpAg"].map((type) => ({
      why: `a ${type} chunk`,
      image: png(8, 2, [chunk(type, Buffer.alloc(4))]),
      decoders: 0,
    }));
    const cases: readonly { why: string; image: Uint8Array; answers?: Answers; decoders: number }[] = [
      { why: "an alpha channel", image: png(8, 6), decoders: 0 },
      { why: "16 bits a sample", image: png(16, 2), decoders: 0 },
      { why: "a palette", image: png(8, 3, [chunk("PLTE", Buffer.alloc(3))]), decoders: 0 },
      ...tagged,
      { why: "a refusal", image: png(8, 2), answers: { fails: true }, decoders: 1 },
      { why: "a YUV frame", image: png(8, 2), answers: { format: "I420" }, decoders: 1 },
      { why: "BGRA, whose fourth byte is alpha", image: png(8, 2), answers: { format: "BGRA" }, decoders: 1 },
      { why: "a frame shown smaller", image: png(8, 2), answers: { displayWidth: 1 }, decoders: 1 },
      { why: "a frame of another size", image: png(8, 2), answers: { size: 12 }, decoders: 1 },
      { why: "padded rows", image: png(8, 2), answers: { plane: { offset: 0, stride: 12 } }, decoders: 1 },
      { why: "an offset plane", image: png(8, 2), answers: { plane: { offset: 4, stride: 8 } }, decoders: 1 },
    ];
    const used = browser((data) => cases.find(({ image }) => image === data)?.answers ?? {});
    const decoded = await Promise.all(cases.map(({ image }) => terminalPngDecoder(image)));
    const decoders = (image: Uint8Array) => used.inits.filter(({ data }) => data === image).length;
    expect(cases.map(({ why, image }, index) => ({ why, decoded: decoded[index], decoders: decoders(image) }))).toEqual(
      cases.map(({ why, decoders: count }) => ({ why, decoded: null, decoders: count })),
    );
    expect(used.canvases).toBe(cases.length);
  });

  test("with no ImageDecoder, and always through browserPngDecoder, a PNG goes to the canvas", async () => {
    const image = png(8, 2);
    const used = browser(() => ({}));
    expect(await browserPngDecoder(image)).toBeNull();
    Reflect.deleteProperty(globalThis, "ImageDecoder");
    expect(await terminalPngDecoder(image)).toBeNull();
    expect(used).toMatchObject({ inits: [], canvases: 2 });
  });
});
