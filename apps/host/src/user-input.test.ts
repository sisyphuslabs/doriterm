import { describe, expect, test } from "bun:test";
import { encodeCredit, encodeFrame, encodeResize, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { isUserInput } from "./user-input.ts";

const join = (...parts: Uint8Array[]): Uint8Array => Buffer.concat(parts);
const automatic = encodeFrame(2, FrameKind.AutomaticInput, new TextEncoder().encode("\x1b[1;1R"));

describe("isUserInput", () => {
  test("flow control and terminal query answers are not input", () => {
    expect(isUserInput(encodeCredit(2, 65_535))).toBe(false);
    expect(isUserInput(join(encodeCredit(2, 1), encodeCredit(RPC_CHANNEL, 2), automatic))).toBe(false);
  });

  test("keys, resizes, focus, RPC requests and pre-framing JSON lines are input", () => {
    expect(isUserInput(encodeFrame(2, FrameKind.Data, Uint8Array.of(0x61)))).toBe(true);
    expect(isUserInput(encodeResize(2, 120, 40))).toBe(true);
    expect(isUserInput(encodeFrame(2, FrameKind.Focus, Uint8Array.of(1)))).toBe(true);
    expect(isUserInput(encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode('{"id":1}')))).toBe(true);
    expect(isUserInput(new TextEncoder().encode('{"jsonrpc":"2.0","method":"hello"}\n'))).toBe(true);
  });

  test("a credit next to a key is input, and so is a frame split across chunks", () => {
    expect(isUserInput(join(encodeCredit(2, 1), encodeFrame(2, FrameKind.Data, Uint8Array.of(0x61))))).toBe(true);
    const credit = encodeCredit(2, 1);
    expect(isUserInput(credit.subarray(0, 5))).toBe(true);
    expect(isUserInput(credit.subarray(0, 11))).toBe(true);
  });
});
