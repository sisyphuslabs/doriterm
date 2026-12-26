import { afterEach, describe, expect, test } from "bun:test";
import { GhosttyCore } from "@wterm/ghostty";
import { ghosttyWasmUrl, loadGhosttyCore } from "./index.ts";

const COLS = 20;
const ROWS = 4;
const IMAGE_ID = 7;
const ST = "\x1b\\";
// Two pixels with a partial and a zero alpha; the zero-alpha pixel keeps non-zero color bytes.
const RGBA = Uint8Array.of(255, 0, 0, 128, 0, 128, 255, 0);
const OTHER_RGBA = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8);
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const header = (id: number): Uint8Array => encode(`\x1b_Ga=T,f=32,s=2,v=1,i=${id},c=2,r=1;${ST}`);

/** The command as a client sends it: the payload is base64 between the header's `;` and its string terminator. */
function originalCommand(id: number, rgba: Uint8Array): Uint8Array {
  const text = new TextDecoder().decode(header(id));
  return encode(text.slice(0, -ST.length) + Buffer.from(rgba).toString("base64") + ST);
}

function bridged(core: GhosttyCore, head: Uint8Array, rgba: Uint8Array): Uint8Array {
  const bytes = core.kittyRgbaCommand(head, rgba);
  if (bytes === null) throw new Error("core.kittyRgbaCommand returned null");
  return bytes;
}

function row(core: GhosttyCore, index: number): string {
  let text = "";
  for (let col = 0; col < COLS; col += 1) text += String.fromCodePoint(core.getCell(index, col).char || 32);
  return text.trimEnd();
}

function snapshot(core: GhosttyCore) {
  const state = core.getGraphicsState();
  return {
    images: (state?.images ?? []).map(({ imageId, version, width, height }) => ({
      imageId,
      version,
      width,
      height,
      rgba: Array.from(core.getGraphicsImage(imageId, version)?.rgba ?? []),
    })),
    placements: state?.placements ?? [],
    rows: Array.from({ length: ROWS }, (_, index) => row(core, index)),
    cursor: core.getCursor(),
  };
}

const pixels = (core: GhosttyCore): number[][] => snapshot(core).images.map((image) => image.rgba);

const live: GhosttyCore[] = [];
async function terminal(load: () => Promise<GhosttyCore> = loadGhosttyCore): Promise<GhosttyCore> {
  const core = await load();
  core.init(COLS, ROWS);
  live.push(core);
  return core;
}
const ownEngine = (): Promise<GhosttyCore> => GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
afterEach(() => {
  for (const core of live.splice(0)) core.dispose();
});

describe("Kitty direct RGBA through core.kittyRgbaCommand", () => {
  test("a partial UTF-8 character, escape or image needs the original wire payload", async () => {
    const [utf8, escape, chunk] = await Promise.all([terminal(), terminal(), terminal()]);
    utf8.writeRaw(Uint8Array.of(0xe2));
    escape.writeString("\x1b[");
    chunk.writeString(`\x1b_Ga=t,f=32,s=1,v=1,i=3,m=1;AAAA${ST}`);
    for (const core of [utf8, escape, chunk]) {
      expect(core.kittyRgbaCommand(header(IMAGE_ID), RGBA)).toBeNull();
    }
    utf8.writeRaw(Uint8Array.of(0x82, 0xac));
    escape.writeString("0m");
    chunk.writeString(`\x1b_Gm=0;/w==${ST}`);
    for (const core of [utf8, escape, chunk]) {
      core.writeRaw(bridged(core, header(IMAGE_ID), RGBA));
      expect(pixels(core)).toContainEqual(Array.from(RGBA));
    }
  });

  test("BGRX swaps red and blue, discards padding and never shares mutable pixels with the caller", async () => {
    const core = await terminal();
    const input = Uint8Array.of(3, 2, 1, 0, 70, 80, 90, 127);
    const command = core.kittyRgbaCommand(header(IMAGE_ID), input, "BGRX");
    if (!command) throw new Error("BGRX not available");
    core.writeRaw(command);
    expect(Array.from(input)).toEqual([3, 2, 1, 0, 70, 80, 90, 127]);
    const image = core.getGraphicsState()?.images[0];
    if (!image) throw new Error("missing image");
    const copy = core.getGraphicsImage(IMAGE_ID, image.version);
    if (!copy) throw new Error("missing pixels");
    copy.rgba.fill(0);
    expect(pixels(core)).toEqual([[1, 2, 3, 255, 90, 80, 70, 255]]);
    core.writeRaw(bridged(core, header(IMAGE_ID), RGBA));
    expect(core.getGraphicsImage(IMAGE_ID, image.version)).toBeNull();
    expect(pixels(core)).toEqual([Array.from(RGBA)]);
  });

  test("draws the same pixels, placement and cursor as the base64 command, and following text lands after it", async () => {
    const [original, viaBridge] = await Promise.all([terminal(ownEngine), terminal(ownEngine)]);

    original.writeRaw(originalCommand(IMAGE_ID, RGBA));
    original.writeRaw(encode("after"));
    viaBridge.writeRaw(bridged(viaBridge, header(IMAGE_ID), RGBA));
    viaBridge.writeRaw(encode("after"));

    const expected = snapshot(original);
    expect(expected.images).toHaveLength(1);
    expect(expected.placements).toHaveLength(1);
    const actual = snapshot(viaBridge);
    expect(actual).toEqual(expected);
    expect(actual.images[0]).toMatchObject({ imageId: IMAGE_ID, width: 2, height: 1, rgba: Array.from(RGBA) });
    expect(actual.placements[0]).toMatchObject({ imageId: IMAGE_ID, row: 0, col: 0, columns: 2, rows: 1 });
    expect(actual.rows.join("\n")).toContain("after");
  });

  test("the pixels belong to the terminal that built the command: another terminal gets no image from the same bytes", async () => {
    const [source, other, bystander] = await Promise.all([terminal(), terminal(), terminal()]);
    const head = header(IMAGE_ID);
    const sent = bridged(source, head, RGBA);

    other.writeRaw(sent);
    for (const core of [source, other]) {
      expect(snapshot(core).images).toEqual([]);
      expect(snapshot(core).placements).toEqual([]);
    }

    source.writeRaw(sent);
    expect(pixels(source)).toEqual([Array.from(RGBA)]);
    expect(snapshot(source).placements).toHaveLength(1);
    expect(snapshot(other).images).toEqual([]);
    expect(snapshot(other).placements).toEqual([]);

    bystander.writeRaw(head);
    bystander.writeRaw(encode("plain"));
    const untouched = snapshot(bystander);
    expect(untouched.images).toEqual([]);
    expect(untouched.placements).toEqual([]);
    expect(untouched.rows[0]).toBe("plain");

    bystander.writeRaw(bridged(bystander, head, OTHER_RGBA));
    expect(pixels(bystander)).toEqual([Array.from(OTHER_RGBA)]);
    expect([pixels(source), pixels(other)]).toEqual([[Array.from(RGBA)], []]);
  });
});
