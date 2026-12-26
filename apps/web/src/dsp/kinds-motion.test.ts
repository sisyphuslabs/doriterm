import { describe, expect, test } from "bun:test";
import { formatElapsed } from "./kinds-motion.tsx";

describe("formatElapsed", () => {
  test("short format shows tenths rounded down under a minute", () => {
    expect(formatElapsed(0, "short")).toBe("0.0s");
    expect(formatElapsed(99, "short")).toBe("0.0s");
    expect(formatElapsed(100, "short")).toBe("0.1s");
    expect(formatElapsed(12345, "short")).toBe("12.3s");
    expect(formatElapsed(12999, "short")).toBe("12.9s");
    expect(formatElapsed(59999, "short")).toBe("59.9s");
  });

  test("short format shows minutes and hours with padded smaller units", () => {
    expect(formatElapsed(60000, "short")).toBe("1m 00s");
    expect(formatElapsed(245000, "short")).toBe("4m 05s");
    expect(formatElapsed(3599999, "short")).toBe("59m 59s");
    expect(formatElapsed(3600000, "short")).toBe("1h 00m");
    expect(formatElapsed(3725000, "short")).toBe("1h 02m");
  });

  test("clock format shows a minute and seconds, then hours", () => {
    expect(formatElapsed(0, "clock")).toBe("0:00");
    expect(formatElapsed(12999, "clock")).toBe("0:12");
    expect(formatElapsed(59999, "clock")).toBe("0:59");
    expect(formatElapsed(60000, "clock")).toBe("1:00");
    expect(formatElapsed(245000, "clock")).toBe("4:05");
    expect(formatElapsed(3599999, "clock")).toBe("59:59");
    expect(formatElapsed(3600000, "clock")).toBe("1:00:00");
    expect(formatElapsed(3723000, "clock")).toBe("1:02:03");
  });

  test("negative and non-finite values read as zero", () => {
    expect(formatElapsed(-500, "short")).toBe("0.0s");
    expect(formatElapsed(-7200000, "short")).toBe("0.0s");
    expect(formatElapsed(-500, "clock")).toBe("0:00");
    expect(formatElapsed(Number.NaN, "short")).toBe("0.0s");
    expect(formatElapsed(Number.POSITIVE_INFINITY, "clock")).toBe("0:00");
  });
});
