import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { END_TOLERANCE_PX, fromEndOf, holdFromEnd, type ReaderInput, type ReplayWriter } from "./hold-view-from-end.ts";
import { type FrameTimer } from "./frame-timing.ts";
import { OutputPacer } from "./output-pacer.ts";
import { bytes, KIB, manualTimers } from "./output-pacer.test-support.ts";

/** Animation frames that run only when the test says so. */
function manualFrames() {
  const frames: (() => void)[] = [];
  const frame: FrameTimer = (run) => {
    frames.push(run);
    return () => frames.splice(frames.indexOf(run), 1);
  };
  return { frame, frames, nextFrame: (): void => frames.shift()?.() };
}

/** A replay's writer the test drives: each `write()` is a batch written to the terminal, `busy` what is still queued. */
function manualReplay() {
  const listeners = new Set<() => void>();
  const replay: { busy: boolean; onWrite: ReplayWriter["onWrite"] } = {
    busy: true,
    onWrite: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    replay,
    write: (): void => {
      for (const listener of listeners) listener();
    },
    get listening(): number {
      return listeners.size;
    },
  };
}

/** The reader's input the test drives: `act()` is a wheel, a touch, a click or a key. */
function manualReader() {
  const listeners = new Set<() => void>();
  const reader: ReaderInput = {
    onInput: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    reader,
    act: (): void => {
      for (const listener of listeners) listener();
    },
    get listening(): number {
      return listeners.size;
    },
  };
}

const scroller = (scrollTop: number, scrollHeight: number, clientHeight = 100) => ({
  scrollTop,
  scrollHeight,
  clientHeight,
});

test("a reader at the end is held there once a batch has painted", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEndOf(element), manualReader().reader, frames.frame);
  element.scrollHeight = 900;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(800);
});

test("the reset's own paint is placed: a reader at the end stays at the bottom of the rows it left standing", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  replay.replay.busy = false;
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEndOf(element), manualReader().reader, frames.frame);
  // The reset renders with the old rows still in the DOM and the scroller moved to the top (#1040's frame).
  element.scrollTop = 0;
  element.scrollHeight = 480;
  expect(frames.frames.length).toBe(1);
  frames.nextFrame();
  expect(element.scrollTop).toBe(380);
  // Nothing written yet: an idle writer does not end the hold before the replay has even started.
  expect(replay.listening).toBe(1);
});

test("a reader at the end is held again after the reset collapses the scroller", () => {
  const element = scroller(400, 500);
  const fromEnd = fromEndOf(element);
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEnd, manualReader().reader, frames.frame);
  // The reset's own render runs before any batch, emptying the scroller: the height and the position drop.
  element.scrollHeight = 100;
  element.scrollTop = 0;
  frames.nextFrame();
  expect(element.scrollTop).toBe(0);
  // The replay's rows then grow it again.
  element.scrollHeight = 900;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(800);
});

test("a reader up in history is put back at their distance from the end as each batch paints", () => {
  const element = scroller(100, 500);
  // Read before the reset, as a reattach does: this is the place that gets destroyed by it.
  const fromEnd = fromEndOf(element);
  element.scrollHeight = 100;
  element.scrollTop = 0;
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEnd, manualReader().reader, frames.frame);
  frames.nextFrame();
  // Too little replayed yet to be that far above the end: the top is as far as it goes.
  element.scrollHeight = 300;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(0);
  element.scrollHeight = 900;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(500);
});

test("the hold outlasts the writer going idle until the last batch written has painted (#1394 review)", () => {
  const element = scroller(100, 500);
  const fromEnd = fromEndOf(element);
  element.scrollHeight = 100;
  element.scrollTop = 0;
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEnd, manualReader().reader, frames.frame);
  frames.nextFrame();
  // The last batch is written: the writer is idle from here, but the batch paints only on the next frame.
  replay.replay.busy = false;
  replay.write();
  expect(element.scrollTop).toBe(0);
  element.scrollHeight = 900;
  frames.nextFrame();
  expect(element.scrollTop).toBe(500);
  expect(replay.listening).toBe(0);
  expect(frames.frames.length).toBe(0);
});

test("wterm's own follow landing at the target is not a reader scrolling away", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEndOf(element), manualReader().reader, frames.frame);
  frames.nextFrame();
  // The batch's render grows the content and follows it to the new end before the hold's frame runs.
  element.scrollHeight = 900;
  element.scrollTop = 800;
  replay.replay.busy = false;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(800);
  expect(replay.listening).toBe(0);
});

test("a batch written before the booked frame runs rebooks it, so one frame places after the latest paint", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEndOf(element), manualReader().reader, frames.frame);
  replay.write();
  replay.write();
  expect(frames.frames.length).toBe(1);
});

test("the emptied scroller alone reads as at the end, which is why the caller measures first", () => {
  expect(fromEndOf(scroller(0, 100))).toBe(0);
});

test("a reader within the tolerance of the end is at it; one at the tolerance is away", () => {
  expect(fromEndOf(scroller(400 - END_TOLERANCE_PX + 1, 500))).toBe(0);
  expect(fromEndOf(scroller(400 - END_TOLERANCE_PX, 500))).toBe(END_TOLERANCE_PX);
});

test("the tolerance is the installed @wterm/dom's own line for a view at its bottom", async () => {
  const bundle = join(dirname(Bun.resolveSync("@wterm/dom", import.meta.dir)), "wterm.js");
  const line = /el\.scrollHeight - el\.scrollTop - el\.clientHeight < (\d+);/.exec(await Bun.file(bundle).text())?.[1];
  expect(line).toBeDefined();
  expect(Number(line)).toBe(END_TOLERANCE_PX);
});

test("the hold lets go when the reader scrolls away from where it put them", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  const reader = manualReader();
  holdFromEnd(element, replay.replay, fromEndOf(element), reader.reader, frames.frame);
  replay.write();
  frames.nextFrame();
  reader.act();
  element.scrollTop = 250;
  element.scrollHeight = 1200;
  replay.write();
  expect(frames.frames.length).toBe(0);
  expect(element.scrollTop).toBe(250);
  expect(replay.listening).toBe(0);
  expect(reader.listening).toBe(0);
});

test("a reader held in history who scrolls elsewhere is let go, with a frame already booked", () => {
  const element = scroller(100, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  const reader = manualReader();
  holdFromEnd(element, replay.replay, fromEndOf(element), reader.reader, frames.frame);
  replay.write();
  frames.nextFrame();
  replay.write();
  reader.act();
  element.scrollTop = 350;
  element.scrollHeight = 1200;
  expect(frames.frames.length).toBe(0);
  expect(element.scrollTop).toBe(350);
  expect(replay.listening).toBe(0);
});

test("a move the reader did not make is placed over: the terminal's own scroll to the top after the hold placed them (#1394)", () => {
  const element = scroller(100, 500);
  const fromEnd = fromEndOf(element);
  const replay = manualReplay();
  const frames = manualFrames();
  holdFromEnd(element, replay.replay, fromEnd, manualReader().reader, frames.frame);
  frames.nextFrame();
  expect(element.scrollTop).toBe(100);
  // The reset's render lands after the hold's frame: wterm scrolls the scroller to the top, with no input from anyone.
  element.scrollTop = 0;
  element.scrollHeight = 900;
  replay.write();
  frames.nextFrame();
  expect(element.scrollTop).toBe(500);
});

test("stop cancels the booked frame and stops listening", () => {
  const element = scroller(400, 500);
  const replay = manualReplay();
  const frames = manualFrames();
  const reader = manualReader();
  const hold = holdFromEnd(element, replay.replay, fromEndOf(element), reader.reader, frames.frame);
  replay.write();
  hold.stop();
  expect(frames.frames.length).toBe(0);
  expect(replay.listening).toBe(0);
  expect(reader.listening).toBe(0);
});

test("a two-burst replay separated by an idle frame keeps the reader at their offset through the second burst (#1363)", () => {
  const element = scroller(150, 500);
  const fromEnd = fromEndOf(element);
  element.scrollHeight = 100;
  element.scrollTop = 0;
  const frames = manualFrames();
  const timers = manualTimers();
  const holds: boolean[] = [];
  const pacer = new OutputPacer(
    (batch) => {
      element.scrollHeight += Math.round(batch.byteLength / 100);
    },
    frames.frame,
    timers.now,
    timers.timer,
  );
  const reader = manualReader();
  holdFromEnd(element, pacer, fromEnd, reader.reader, frames.frame);
  pacer.replay({ srtt: () => 300, hold: (held) => holds.push(held) });
  // Reset frame renders before the first burst arrives.
  frames.nextFrame();
  // Burst 1 arrives and writes immediately while the replay's paint is held.
  pacer.push(bytes(100 * KIB));
  // An idle frame runs between bursts: the hold must stay active because the replay is still open.
  frames.nextFrame();
  expect(element.scrollTop).toBe(Math.max(0, element.scrollHeight - element.clientHeight - fromEnd));
  expect(reader.listening).toBe(1);
  // Time passes between credit-limited bursts (under the 500 ms quiet window for SRTT=300).
  timers.advance(200);
  pacer.push(bytes(100 * KIB));
  frames.nextFrame();
  expect(element.scrollTop).toBe(element.scrollHeight - element.clientHeight - fromEnd);
  expect(reader.listening).toBe(1);
  // Quiet window elapses: the replay releases paint and notifies write listeners one last time.
  timers.advance(500);
  expect(holds).toEqual([true, false]);
  frames.nextFrame();
  expect(element.scrollTop).toBe(element.scrollHeight - element.clientHeight - fromEnd);
  expect(reader.listening).toBe(0);
});

test("a reader who scrolls between two replay bursts is not pulled back by the second burst (#1363)", () => {
  const element = scroller(400, 500);
  const fromEnd = fromEndOf(element);
  element.scrollHeight = 100;
  element.scrollTop = 0;
  const frames = manualFrames();
  const timers = manualTimers();
  const pacer = new OutputPacer(
    (batch) => {
      element.scrollHeight += Math.round(batch.byteLength / 100);
    },
    frames.frame,
    timers.now,
    timers.timer,
  );
  const reader = manualReader();
  holdFromEnd(element, pacer, fromEnd, reader.reader, frames.frame);
  pacer.replay({ srtt: () => 300, hold: () => {} });
  frames.nextFrame();
  pacer.push(bytes(100 * KIB));
  frames.nextFrame();
  expect(element.scrollTop).toBe(element.scrollHeight - element.clientHeight);
  // User scrolls away during the idle gap between bursts.
  reader.act();
  element.scrollTop = 200;
  timers.advance(200);
  pacer.push(bytes(100 * KIB));
  frames.nextFrame();
  expect(element.scrollTop).toBe(200);
  expect(reader.listening).toBe(0);
});
