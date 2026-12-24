import { describe, expect, test } from "bun:test";
import { DspReader, type DspMessage } from "./reader.ts";

const encoder = new TextEncoder();
const message = (verb: string, body: string, params = ""): Uint8Array =>
  encoder.encode(`\x1b_dsp;${verb};${params}${body}\x1b\\`);

const plain = (messages: readonly DspMessage[]) => messages.map(({ end: _end, ...rest }) => rest);

describe("DspReader", () => {
  test("reads a message with no parameters", () => {
    expect(plain(new DspReader().read(message("q", '{"q":"hello"}')))).toEqual([
      { verb: "q", params: {}, body: '{"q":"hello"}' },
    ]);
  });

  test("a message cut at every byte comes out whole and once", () => {
    const whole = message("f", '{"sf":"s1","ops":[]}');
    for (let cut = 1; cut < whole.length; cut += 1) {
      const reader = new DspReader();
      const found = [...reader.read(whole.subarray(0, cut)), ...reader.read(whole.subarray(cut))];
      expect(plain(found)).toEqual([{ verb: "f", params: {}, body: '{"sf":"s1","ops":[]}' }]);
    }
  });

  test("output around a message is skipped, Kitty graphics included", () => {
    const around = Uint8Array.from([
      ...encoder.encode("ls\r\n\x1b_Gi=1;AAAA\x1b\\"),
      ...message("o", '{"id":"s1"}'),
      ...encoder.encode("\x1b[31mred"),
    ]);
    expect(new DspReader().read(around).map((found) => found.verb)).toEqual(["o"]);
  });

  test("says where in the bytes each message ended, even when it began in an earlier chunk", () => {
    const whole = message("o", '{"id":"s1"}');
    const reader = new DspReader();
    expect(reader.read(Uint8Array.from([...encoder.encode("before"), ...whole.subarray(0, 5)]))).toEqual([]);
    const [found] = reader.read(Uint8Array.from([...whole.subarray(5), ...encoder.encode("after")]));
    expect(found?.end).toBe(whole.length - 5);
  });

  test("reads parameters only when another semicolon follows them", () => {
    const [found] = plain(new DspReader().read(message("b", "AAAA", "mime=image/png;")));
    expect(found).toEqual({ verb: "b", params: { mime: "image/png" }, body: "AAAA" });
    const [json] = new DspReader().read(message("f", '{"a":"x=1;y"}'));
    expect(json?.params).toEqual({});
  });

  test("joins chunks, even when a split falls inside a character", () => {
    const text = encoder.encode('{"t":"한글"}');
    const first = Uint8Array.from([...encoder.encode("\x1b_dsp;f;c=k;m=1;"), ...text.subarray(0, 7), 0x1b, 0x5c]);
    const second = Uint8Array.from([...encoder.encode("\x1b_dsp;f;c=k;"), ...text.subarray(7), 0x1b, 0x5c]);
    const reader = new DspReader();
    expect(reader.read(first)).toEqual([]);
    expect(plain(reader.read(second))).toEqual([{ verb: "f", params: { c: "k", m: "1" }, body: '{"t":"한글"}' }]);
  });

  test("a message that interrupts a chunked one is still handled", () => {
    const reader = new DspReader();
    reader.read(message("f", "{", "c=k;m=1;"));
    expect(reader.read(message("x", '{"id":"s1"}')).map((found) => found.verb)).toEqual(["x"]);
    expect(plain(reader.read(message("f", "}", "c=k;")))).toEqual([{ verb: "f", params: { c: "k" }, body: "}" }]);
  });

  test("joins thousands of chunks in linear time without mutating copied buffers", () => {
    const reader = new DspReader();
    const count = 4_000;
    const piece = "a".repeat(256);
    for (let index = 0; index < count - 1; index += 1) {
      expect(reader.read(message("b", piece, "c=big;m=1;"))).toEqual([]);
    }
    const [joined] = plain(reader.read(message("b", piece, "c=big;")));
    expect(joined?.verb).toBe("b");
    expect(joined?.body.length).toBe(count * piece.length);
  });

  test("detaches buffered chunks from oversized parent PTY buffers", () => {
    const reader = new DspReader();
    const payload = message("f", "hello-", "c=slice;m=1;");
    const backing = new Uint8Array(64 * 1024);
    backing.set(payload, 0);
    expect(reader.read(backing.subarray(0, payload.byteLength))).toEqual([]);
    backing.fill(0x58);
    const [joined] = plain(reader.read(message("f", "world", "c=slice;")));
    expect(joined).toEqual({ verb: "f", params: { c: "slice", m: "1" }, body: "hello-world" });
  });
});
