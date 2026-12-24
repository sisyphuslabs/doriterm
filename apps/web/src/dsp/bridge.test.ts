import { describe, expect, test } from "bun:test";
import { createDspBridge } from "./bridge.ts";
import { DspSession } from "./session.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function fakeSession() {
  const seen: string[] = [];
  const session = new DspSession(
    {
      reply: () => undefined,
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
    },
    [],
  );
  const read = session.read.bind(session);
  session.read = (bytes) => {
    seen.push(decoder.decode(bytes));
    read(bytes);
  };
  return { session, seen };
}

describe("createDspBridge", () => {
  test("bounds pending bytes before attach and keeps the newest chunks", () => {
    const bridge = createDspBridge(10);
    bridge.read(encoder.encode("1234"));
    bridge.read(encoder.encode("5678"));
    bridge.read(encoder.encode("90ab"));
    const { session, seen } = fakeSession();
    bridge.attach(session);
    expect(seen).toEqual(["5678", "90ab"]);
    expect(seen.join("").length).toBeLessThanOrEqual(10);
  });

  test("truncates a single oversized chunk to the trailing pending cap", () => {
    const bridge = createDspBridge(6);
    bridge.read(encoder.encode("old"));
    bridge.read(encoder.encode("abcdefghij"));
    const { session, seen } = fakeSession();
    bridge.attach(session);
    expect(seen).toEqual(["efghij"]);
  });

  test("reset clears queued pending bytes and resets the byte budget", () => {
    const bridge = createDspBridge(8);
    bridge.read(encoder.encode("123456"));
    bridge.reset();
    bridge.read(encoder.encode("abcd"));
    bridge.read(encoder.encode("efgh"));
    const { session, seen } = fakeSession();
    bridge.attach(session);
    expect(seen).toEqual(["abcd", "efgh"]);
  });
});
