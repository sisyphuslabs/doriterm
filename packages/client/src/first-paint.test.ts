import { describe, expect, test } from "bun:test";
import { FirstPaint } from "./first-paint.ts";
import { FIRST_PAINT } from "./testing/fixtures.ts";

const encoder = new TextEncoder();
const PAINT = encoder.encode(FIRST_PAINT);
const WINDOWS_PAINT = encoder.encode(FIRST_PAINT.replace("\u001b[?9001l", "\u001b[?1004h\u001b[?9001h"));

describe("FirstPaint", () => {
  test("a core's paint is painting from its start mark and painted at its end mark", () => {
    const paint = new FirstPaint();
    const end = new TextDecoder().decode(PAINT).indexOf("\u001b[?9001l");
    expect(paint.read(PAINT.subarray(0, end))).toBe("painting");
    expect(paint.read(PAINT.subarray(end))).toBe("painted");
    expect(paint.read(encoder.encode("\u001b[?9001l later"))).toBe("painted");
  });

  test("marks split anywhere across chunks are joined", () => {
    for (const painted of [PAINT, WINDOWS_PAINT]) {
      for (let cut = 1; cut < painted.length; cut += 1) {
        const paint = new FirstPaint();
        for (let at = 0; at < painted.length; at += cut) paint.read(painted.subarray(at, at + cut));
        expect(paint.state).toBe("painted");
      }
    }
  });

  test("a Windows core's paint ends at win32-input-mode set, as ConPTY leaves it (#3192)", () => {
    const paint = new FirstPaint();
    const end = new TextDecoder().decode(WINDOWS_PAINT).indexOf("\u001b[?9001h");
    expect(paint.read(WINDOWS_PAINT.subarray(0, end))).toBe("painting");
    expect(paint.read(WINDOWS_PAINT.subarray(end))).toBe("painted");
  });

  test("a stream that does not open with the start mark is not a core paint", () => {
    const paint = new FirstPaint();
    expect(paint.read(encoder.encode("$ "))).toBe("none");
    expect(paint.read(PAINT)).toBe("none");
  });

  test("a stream whose first chunk is shorter than the start mark waits to decide", () => {
    const paint = new FirstPaint();
    expect(paint.read(PAINT.subarray(0, 2))).toBe("unknown");
    expect(paint.read(PAINT.subarray(2, 40))).toBe("painting");
  });
});
