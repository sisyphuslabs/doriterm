import { expect, test } from "bun:test";
import { FRAME_BYTES } from "./catch-up.ts";
import { HIDDEN_DRAIN_MS, OutputPacer } from "./output-pacer.ts";
import { manualFrames, manualTimers, text } from "./output-pacer.test-support.ts";

// Observe writes and credit on the same timeline as the output-pacer-credit model.
function capture() {
  const frames = manualFrames();
  const timers = manualTimers();
  const events: string[] = [];
  const decoder = new TextDecoder();
  const pacer = new OutputPacer((batch) => events.push(decoder.decode(batch)), frames.frame, timers.now, timers.timer);
  return { pacer, frames, timers, events };
}

test("the second frame writes the unwritten suffix and credits each push after the shared write", () => {
  const { pacer, frames, events } = capture();
  const half = FRAME_BYTES / 2;
  const ab = "a".repeat(half) + "b".repeat(half);
  const c = "c".repeat(half);
  const d = "d".repeat(half);
  pacer.push(text(ab + c), (n) => events.push(`abc:${n}`));
  pacer.push(text(d), (n) => events.push(`d:${n}`));
  frames.nextFrame();
  expect(events).toEqual([ab, `abc:${FRAME_BYTES}`]);

  frames.nextFrame();

  expect(events.slice(2)).toEqual([c + d, `abc:${half}`, `d:${half}`]);
});

test("hiding the app replaces a booked frame with the background drain", () => {
  const { pacer, frames, timers, events } = capture();
  pacer.push(text("d"));

  pacer.setHidden(true);

  expect(frames.frames).toHaveLength(0);
  expect(events).toEqual([]);
  timers.advance(HIDDEN_DRAIN_MS);
  expect(events).toEqual(["d"]);
});

test("writePending drains a closed stream across a resize even when the pane is offscreen", () => {
  const { pacer, events } = capture();
  pacer.push(text("abc"), (n) => events.push(`abc:${n}`));
  pacer.inOrder(() => events.push("resize"));
  pacer.push(text("d"), (n) => events.push(`d:${n}`));
  pacer.setVisible(false);
  pacer.streamClosed();
  expect(events).toEqual([]);

  pacer.writePending();

  expect(events).toEqual(["abc", "abc:3", "resize", "d", "d:1"]);
});
