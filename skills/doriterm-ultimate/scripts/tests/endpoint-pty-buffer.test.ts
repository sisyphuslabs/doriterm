import { describe, expect, test } from "bun:test";
import {
  HEAD_CAPACITY,
  TAIL_CAPACITY,
  TerminalBufferCursorError,
  TerminalHeadTailBuffer,
  textAfter,
  viewOf,
} from "../endpoint/pty/buffer.ts";

const bytes = (length: number, fill = 0x61): Uint8Array => new Uint8Array(length).fill(fill);
const filled = (...chunks: Uint8Array[]): TerminalHeadTailBuffer => {
  const buffer = new TerminalHeadTailBuffer();
  for (const chunk of chunks) buffer.append(chunk);
  return buffer;
};
const cursorError = (run: () => unknown): TerminalBufferCursorError => {
  try {
    run();
  } catch (error) {
    if (error instanceof TerminalBufferCursorError) return error;
    throw error;
  }
  throw new Error("no cursor error");
};

describe("the head and tail window", () => {
  test("keeps bunshin's 4096 head bytes and 57344 tail bytes", () => {
    const view = filled(bytes(4_096 + 57_344 + 1)).view();
    expect([view.head.byteLength, view.tail.byteLength, view.omittedBytes]).toEqual([
      4_096, 57_344, 1,
    ]);
  });

  test("keeps everything below the two capacities, with no bytes omitted", () => {
    const view = filled(
      new TextEncoder().encode("hello "),
      new TextEncoder().encode("world"),
    ).view();
    expect(textAfter(view)).toBe("hello world");
    expect(view.totalBytes).toBe(11);
    expect(view.omittedBytes).toBe(0);
  });

  test("an empty write leaves the total cursor where it was", () => {
    const buffer = filled(bytes(3), new Uint8Array(0));
    expect(buffer.view().totalBytes).toBe(3);
  });

  test("past both capacities it keeps the first head and the newest tail and counts the gap", () => {
    const total = HEAD_CAPACITY + TAIL_CAPACITY + 1000;
    const stream = new Uint8Array(total);
    for (let at = 0; at < total; at += 1) stream[at] = at % 251;
    const view = filled(stream.subarray(0, 7000), stream.subarray(7000)).view();
    expect(view.totalBytes).toBe(total);
    expect(view.omittedBytes).toBe(1000);
    expect(view.head).toEqual(stream.subarray(0, HEAD_CAPACITY));
    expect(view.tail).toEqual(stream.subarray(total - TAIL_CAPACITY));
    expect(view.tailOffset).toBe(total - TAIL_CAPACITY);
  });

  test("a chunk larger than the tail ring replaces the whole ring", () => {
    const view = filled(bytes(HEAD_CAPACITY + 10, 0x62), bytes(TAIL_CAPACITY + 5, 0x63)).view();
    expect(view.tail.byteLength).toBe(TAIL_CAPACITY);
    expect(view.tail.every((byte) => byte === 0x63)).toBe(true);
    expect(view.head.every((byte) => byte === 0x62)).toBe(true);
    expect(view.omittedBytes).toBe(15);
  });
});

describe("textAfter, bunshin's cursor rules", () => {
  test("a cursor at the total is an empty answer", () => {
    expect(textAfter(filled(bytes(5)).view(), 5)).toBe("");
  });

  test("a cursor past the total is cursor_past_end with bunshin's message", () => {
    const error = cursorError(() => textAfter(filled(bytes(5)).view(), 6));
    expect(error.kind).toBe("cursor_past_end");
    expect(error.message).toBe("lastSeq 6 is past totalBytes 5");
  });

  test("a cursor inside a window that omitted nothing replays from that byte", () => {
    const view = filled(new TextEncoder().encode("abcdef")).view();
    expect(textAfter(view, 2)).toBe("cdef");
    expect(textAfter(view, 0)).toBe("abcdef");
  });

  test("a cursor before the retained tail is replay_gap naming where replay starts", () => {
    const view = filled(bytes(HEAD_CAPACITY + TAIL_CAPACITY + 10)).view();
    const error = cursorError(() => textAfter(view, view.tailOffset - 1));
    expect(error.kind).toBe("replay_gap");
    expect(error.message).toBe(
      `lastSeq ${view.tailOffset - 1} is no longer retained; replay is available from ${view.tailOffset}`,
    );
  });

  test("a cursor at or after the retained tail replays from the tail", () => {
    const view = filled(
      bytes(HEAD_CAPACITY + TAIL_CAPACITY + 10),
      new TextEncoder().encode("end"),
    ).view();
    expect(textAfter(view, view.totalBytes - 3)).toBe("end");
    expect(textAfter(view, view.tailOffset).length).toBe(TAIL_CAPACITY);
  });

  test("a multibyte character split across the head and tail seam decodes as one character", () => {
    const han = new TextEncoder().encode("한");
    const view = filled(bytes(HEAD_CAPACITY - 1), han, new TextEncoder().encode("!")).view();
    expect(view.head.byteLength).toBe(HEAD_CAPACITY);
    expect(view.tail.byteLength).toBe(3);
    expect(textAfter(view).endsWith("한!")).toBe(true);
    expect(textAfter(view)).not.toContain("\uFFFD");
  });

  test("bytes that are not UTF-8 decode lossily to the replacement character", () => {
    expect(textAfter(filled(new Uint8Array([0x61, 0xff, 0x62])).view())).toBe("a\uFFFDb");
  });

  test("a stored head and tail answer every cursor as the live buffer does", () => {
    const live = filled(
      bytes(HEAD_CAPACITY + TAIL_CAPACITY + 10),
      new TextEncoder().encode("z"),
    ).view();
    const stored = viewOf(live.head, live.tail, live.totalBytes);
    expect(stored.omittedBytes).toBe(live.omittedBytes);
    expect(stored.tailOffset).toBe(live.tailOffset);
    expect(textAfter(stored, live.totalBytes - 1)).toBe("z");
    expect(cursorError(() => textAfter(stored, 0)).kind).toBe("replay_gap");
  });
});
