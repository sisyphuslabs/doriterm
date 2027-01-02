import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { FRAME_BYTES } from "./catch-up.ts";
import { OutputPacer } from "./output-pacer.ts";
import { SYNCHRONIZED_HOLD_CAP_MS, SYNCHRONIZED_UNPACED_MS } from "./held-update.ts";
import { bytes, CLOSE, KIB, manualFrames, manualTimers, OPEN, text } from "./output-pacer.test-support.ts";

describe("OutputPacer.busy", () => {
  test("it reports queued output until a frame writes it", () => {
    const frames = manualFrames();
    const written: number[] = [];
    const pacer = new OutputPacer(
      (frame) => written.push(frame.byteLength),
      frames.frame,
      () => 0,
    );
    expect(pacer.busy).toBe(false);
    pacer.push(bytes(4));
    expect(pacer.busy).toBe(true);
    frames.nextFrame();
    expect(pacer.busy).toBe(false);
    expect(written).toEqual([4]);
  });
});

describe("OutputPacer (#560)", () => {
  test("output that arrives within a frame is written once, on the frame, and credited only then", () => {
    const clock = manualFrames();
    const written: number[] = [];
    const credited: number[] = [];
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), clock.frame);
    for (const size of [10, 20, 30]) pacer.push(bytes(size), (count) => credited.push(count));
    expect(written).toEqual([]);
    expect(credited).toEqual([]);
    clock.nextFrame();
    expect(written).toEqual([60]);
    expect(credited).toEqual([10, 20, 30]);
  });

  test("a flood is written at most FRAME_BYTES a frame, in order, with credit for exactly what was written", () => {
    const clock = manualFrames();
    const written: Uint8Array[] = [];
    let credited = 0;
    const pacer = new OutputPacer((batch) => written.push(batch), clock.frame);
    pacer.push(bytes(FRAME_BYTES + 100, 0x61), (count) => (credited += count));
    pacer.push(bytes(50, 0x62), (count) => (credited += count));
    clock.nextFrame();
    expect(written.map((batch) => batch.byteLength)).toEqual([FRAME_BYTES]);
    expect(credited).toBe(FRAME_BYTES);
    clock.nextFrame();
    expect(written.map((batch) => batch.byteLength)).toEqual([FRAME_BYTES, 150]);
    expect(credited).toBe(FRAME_BYTES + 150);
    expect([...(written[1] ?? [])]).toEqual([...bytes(100, 0x61), ...bytes(50, 0x62)]);
    expect(clock.frames).toHaveLength(0);
  });

  test("out of view nothing is written or credited; once it shows, what waited is written at once, with its credit", () => {
    const clock = manualFrames();
    const written: number[] = [];
    let credited = 0;
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), clock.frame);
    pacer.setVisible(false);
    pacer.push(bytes(5), (count) => (credited += count));
    pacer.push(bytes(7), (count) => (credited += count));
    expect(clock.frames).toHaveLength(0);
    expect(written).toEqual([]);
    expect(credited).toBe(0);
    pacer.setVisible(true);
    expect(written).toEqual([12]);
    expect(credited).toBe(12);
    expect(clock.frames).toHaveLength(0);
  });

  test("a tab shown again writes all that waited in one batch, however many frames' bytes, then paces what follows (#1588)", () => {
    const clock = manualFrames();
    const written: Uint8Array[] = [];
    let credited = 0;
    const pacer = new OutputPacer((batch) => written.push(batch), clock.frame);
    pacer.setVisible(false);
    pacer.push(bytes(FRAME_BYTES * 10, 0x61), (count) => (credited += count));
    pacer.push(bytes(7, 0x62), (count) => (credited += count));
    pacer.setVisible(true);
    expect(written.map((batch) => batch.byteLength)).toEqual([FRAME_BYTES * 10 + 7]);
    expect([...(written[0] ?? new Uint8Array()).subarray(FRAME_BYTES * 10)]).toEqual([...bytes(7, 0x62)]);
    expect(credited).toBe(FRAME_BYTES * 10 + 7);
    // Output after it is a live flood again: a frame's bytes a frame (#560).
    pacer.push(bytes(FRAME_BYTES * 2));
    expect(written).toHaveLength(1);
    clock.nextFrame();
    expect(written.slice(1).map((batch) => batch.byteLength)).toEqual([FRAME_BYTES]);
  });

  test("drop forgets queued output without crediting it", () => {
    const clock = manualFrames();
    const written: number[] = [];
    let credited = 0;
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), clock.frame);
    pacer.push(bytes(9), (count) => (credited += count));
    pacer.drop();
    expect(clock.frames).toHaveLength(0);
    pacer.push(bytes(4));
    clock.nextFrame();
    expect(written).toEqual([4]);
    expect(credited).toBe(0);
  });
});

/** A pacer whose synchronized updates hold the paint, on fake frames and timers. */
function holdingUpdates() {
  const frames = manualFrames();
  const timers = manualTimers();
  const written: number[] = [];
  const holds: boolean[] = [];
  const pacer = new OutputPacer((batch) => written.push(batch.byteLength), frames.frame, timers.now, timers.timer);
  pacer.holdSynchronized((held) => holds.push(held));
  return { frames, timers, written, holds, pacer };
}

describe("OutputPacer in a synchronized update (#757)", () => {
  test("an update is written as it arrives, uncapped, with its credit, and output after it is paced again", () => {
    const clock = manualFrames();
    const written: number[] = [];
    let credited = 0;
    const pacer = new OutputPacer(
      (batch) => written.push(batch.byteLength),
      clock.frame,
      () => 0,
    );
    const credit = (count: number): void => void (credited += count);
    pacer.push(text(OPEN), credit);
    clock.nextFrame();
    expect(written).toEqual([OPEN.length]);
    // A whole transcript, far over a frame's bytes, arrives in pieces while the update is open: each is written at once.
    pacer.push(bytes(FRAME_BYTES * 3), credit);
    pacer.push(bytes(FRAME_BYTES * 2), credit);
    expect(written).toEqual([OPEN.length, FRAME_BYTES * 3, FRAME_BYTES * 2]);
    expect(credited).toBe(OPEN.length + FRAME_BYTES * 5);
    expect(clock.frames).toHaveLength(0);
    // The update ends inside a piece: up to its end at once, the rest a frame's bytes at a time.
    const ending = new Uint8Array([...text(CLOSE), ...bytes(FRAME_BYTES * 2)]);
    pacer.push(ending, credit);
    expect(written.slice(3)).toEqual([CLOSE.length]);
    clock.nextFrame();
    expect(written.slice(4)).toEqual([FRAME_BYTES]);
    clock.nextFrame();
    expect(written.slice(5)).toEqual([FRAME_BYTES]);
    expect(credited).toBe(OPEN.length + FRAME_BYTES * 5 + ending.byteLength);
  });

  test("an update opened in a frame's batch has the rest of the queue written in that frame", () => {
    const clock = manualFrames();
    const written: number[] = [];
    const pacer = new OutputPacer(
      (batch) => written.push(batch.byteLength),
      clock.frame,
      () => 0,
    );
    // The update is larger than a catch-up frame's bytes, so the frame has no room left for what follows it.
    pacer.push(new Uint8Array([...text(OPEN), ...bytes(FRAME_BYTES * 20)]));
    pacer.push(text(CLOSE));
    pacer.push(bytes(FRAME_BYTES + 1));
    clock.nextFrame();
    expect(written).toEqual([OPEN.length + FRAME_BYTES * 20 + CLOSE.length]);
    clock.nextFrame();
    expect(written.slice(1)).toEqual([FRAME_BYTES]);
  });

  test("an update still arriving past the terminal's own hold keeps the paint held and is written as it arrives, then drawn when it closes (#2040)", () => {
    const { frames, timers, written, holds, pacer } = holdingUpdates();
    pacer.push(text(OPEN));
    frames.nextFrame();
    expect(holds).toEqual([true]);
    // A starved page takes a whole transcript in over seconds, a piece every 300 ms.
    for (let at = 0; at < 3000; at += 300) {
      pacer.push(bytes(FRAME_BYTES * 4));
      timers.advance(300);
    }
    expect(written.slice(1)).toEqual(Array.from({ length: 10 }, () => FRAME_BYTES * 4));
    expect(frames.frames).toHaveLength(0);
    expect(holds).toEqual([true]);
    pacer.push(text(CLOSE));
    expect(holds).toEqual([true, false]);
  });

  test("an update left open with nothing more coming is let go a terminal's hold after its last bytes, and paced again (#853)", () => {
    const { frames, timers, written, holds, pacer } = holdingUpdates();
    pacer.push(text(OPEN));
    frames.nextFrame();
    pacer.push(bytes(FRAME_BYTES * 2));
    timers.advance(SYNCHRONIZED_UNPACED_MS - 1);
    expect(holds).toEqual([true]);
    timers.advance(1);
    expect(holds).toEqual([true, false]);
    // Past the hold, what the program writes into the open update is paced again.
    pacer.push(bytes(FRAME_BYTES * 2));
    expect(written).toHaveLength(2);
    frames.nextFrame();
    expect(written.slice(2)).toEqual([FRAME_BYTES]);
  });

  test("on a link whose round trip nears a second, an update waits 1.5 x SRTT + 50 ms between its bytes, never less than the terminal's hold (#2306)", () => {
    const { frames, timers, holds, pacer } = holdingUpdates();
    // The attach that brought the view its replay measured the link: a 900 ms round trip.
    pacer.replay({ srtt: () => 900, hold: () => undefined });
    pacer.push(bytes(64));
    timers.advance(1500);
    frames.nextFrame();
    pacer.push(text(OPEN));
    frames.nextFrame();
    pacer.push(bytes(FRAME_BYTES));
    // The next credit window is a round trip away: past the fixed second, the update is still on its way.
    timers.advance(SYNCHRONIZED_UNPACED_MS);
    expect(holds).toEqual([true]);
    timers.advance(1.5 * 900 + 50 - SYNCHRONIZED_UNPACED_MS - 1);
    expect(holds).toEqual([true]);
    timers.advance(1);
    expect(holds).toEqual([true, false]);
  });

  test("on a fast link an update left open is still let go the terminal's hold after its last bytes, not sooner (#853, #2306)", () => {
    const { frames, timers, holds, pacer } = holdingUpdates();
    // A 300 ms round trip makes 1.5 x SRTT + 50 = 500 ms: the 1 s hold is the floor.
    pacer.replay({ srtt: () => 300, hold: () => undefined });
    pacer.push(bytes(64));
    timers.advance(1500);
    frames.nextFrame();
    pacer.push(text(OPEN));
    frames.nextFrame();
    pacer.push(bytes(FRAME_BYTES));
    timers.advance(SYNCHRONIZED_UNPACED_MS - 1);
    expect(holds).toEqual([true]);
    timers.advance(1);
    expect(holds).toEqual([true, false]);
  });

  test("an update that keeps arriving is let go at the hold's cap, so a program that never closes one is still drawn (#2040)", () => {
    const { frames, timers, holds, pacer } = holdingUpdates();
    pacer.push(text(OPEN));
    frames.nextFrame();
    for (let at = 0; at < SYNCHRONIZED_HOLD_CAP_MS; at += 250) {
      pacer.push(bytes(64));
      timers.advance(at + 250 >= SYNCHRONIZED_HOLD_CAP_MS ? 249 : 250);
    }
    expect(holds).toEqual([true]);
    timers.advance(1);
    expect(holds).toEqual([true, false]);
  });

  test("an update met inside an attach replay takes the paint hold over, so the paint is never let go between them (#812, #2040)", () => {
    const { frames, timers, holds, pacer } = holdingUpdates();
    const replayHolds: boolean[] = [];
    pacer.replay({ srtt: () => 300, hold: (held) => replayHolds.push(held) });
    pacer.push(new Uint8Array([...text(OPEN), ...bytes(FRAME_BYTES)]));
    expect(holds).toEqual([true]);
    expect(replayHolds).toEqual([true, false]);
    timers.advance(300);
    pacer.push(text(CLOSE));
    frames.nextFrame();
    expect(holds).toEqual([true, false]);
  });

  test("out of view an update waits like any output, and drop forgets that one was open", () => {
    const clock = manualFrames();
    const written: number[] = [];
    const pacer = new OutputPacer(
      (batch) => written.push(batch.byteLength),
      clock.frame,
      () => 0,
    );
    pacer.push(text(OPEN));
    clock.nextFrame();
    pacer.setVisible(false);
    pacer.push(bytes(10));
    expect(written).toEqual([OPEN.length]);
    pacer.setVisible(true);
    expect(written.slice(1)).toEqual([10]);
    pacer.drop();
    pacer.push(bytes(FRAME_BYTES * 2));
    expect(written).toHaveLength(2);
    clock.nextFrame();
    expect(written.slice(2)).toEqual([FRAME_BYTES]);
  });

  test("drop lets an update's paint hold go: the stream it came from is gone (#2040)", () => {
    const { frames, holds, pacer } = holdingUpdates();
    pacer.push(text(OPEN));
    frames.nextFrame();
    expect(holds).toEqual([true]);
    pacer.drop();
    expect(holds).toEqual([true, false]);
  });

  test("each write of a held update gives its credit back as it is written, so the core sends the rest (#2040)", () => {
    const { frames, timers, written, pacer } = holdingUpdates();
    let credited = 0;
    const credit = (count: number): void => void (credited += count);
    pacer.push(text(OPEN), credit);
    frames.nextFrame();
    for (let piece = 1; piece <= 5; piece += 1) {
      timers.advance(300);
      pacer.push(bytes(FRAME_BYTES * 4), credit);
      expect(credited).toBe(OPEN.length + FRAME_BYTES * 4 * piece);
    }
    expect(written).toHaveLength(6);
  });

  test("an update held while the app is hidden is written and credited as it arrives, and drawn when it closes (#2040)", () => {
    const { frames, timers, written, holds, pacer } = holdingUpdates();
    let credited = 0;
    const credit = (count: number): void => void (credited += count);
    pacer.push(text(OPEN), credit);
    frames.nextFrame();
    pacer.setHidden(true);
    pacer.push(bytes(FRAME_BYTES * 3), credit);
    expect(written).toEqual([OPEN.length, FRAME_BYTES * 3]);
    expect(credited).toBe(OPEN.length + FRAME_BYTES * 3);
    timers.advance(500);
    pacer.push(text(CLOSE), credit);
    expect(holds).toEqual([true, false]);
  });
});

describe("OutputPacer while the app is hidden (D5)", () => {
  test("a drain every 50 ms writes the whole queue at once, credited, with no frame booked", () => {
    const frames = manualFrames();
    const timers = manualTimers();
    const written: number[] = [];
    let credited = 0;
    const credit = (count: number): void => void (credited += count);
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), frames.frame, timers.now, timers.timer);
    pacer.setHidden(true);
    for (let at = 0; at < 3; at += 1) pacer.push(bytes(20 * KIB), credit);
    expect(frames.frames).toHaveLength(0);
    timers.advance(49);
    expect(written).toEqual([]);
    timers.advance(1);
    expect(written).toEqual([60 * KIB]);
    expect(credited).toBe(60 * KIB);
    expect(frames.frames).toHaveLength(0);
    // The drain goes on while the app stays hidden.
    pacer.push(bytes(KIB), credit);
    timers.advance(50);
    expect(written).toEqual([60 * KIB, KIB]);
    expect(frames.frames).toHaveLength(0);
  });

  test("shown again, what waited is written at once, and later output is paced again", () => {
    const frames = manualFrames();
    const timers = manualTimers();
    const written: number[] = [];
    let credited = 0;
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), frames.frame, timers.now, timers.timer);
    pacer.setHidden(true);
    pacer.push(bytes(5 * KIB), (count) => (credited += count));
    pacer.setHidden(false);
    expect(written).toEqual([5 * KIB]);
    expect(credited).toBe(5 * KIB);
    expect(pacer.busy).toBe(false);
    timers.advance(50);
    expect(written).toEqual([5 * KIB]);
    pacer.push(bytes(20 * KIB));
    expect(written).toEqual([5 * KIB]);
    frames.nextFrame();
    expect(written).toEqual([5 * KIB, FRAME_BYTES]);
  });

  test("a pane out of view takes nothing while the app is hidden either", () => {
    const frames = manualFrames();
    const timers = manualTimers();
    const written: number[] = [];
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), frames.frame, timers.now, timers.timer);
    pacer.setVisible(false);
    pacer.setHidden(true);
    pacer.push(bytes(KIB));
    timers.advance(100);
    pacer.setHidden(false);
    expect(written).toEqual([]);
    pacer.setVisible(true);
    frames.nextFrame();
    expect(written).toEqual([KIB]);
  });
});

describe("OutputPacer catching up a backlog (D5)", () => {
  test("back in the app, a backlog over two frames' bytes is written in one frame, up to one credit window, in order", () => {
    const frames = manualFrames();
    const timers = manualTimers();
    const written: Uint8Array[] = [];
    const pacer = new OutputPacer((batch) => written.push(batch), frames.frame, timers.now, timers.timer);
    pacer.setHidden(true);
    pacer.setHidden(false);
    const pushed = [bytes(100 * KIB, 0x61), bytes(100 * KIB, 0x62), bytes(100 * KIB, 0x63)];
    for (const piece of pushed) pacer.push(piece);
    frames.nextFrame();
    expect(written.map((batch) => batch.byteLength)).toEqual([256 * KIB]);
    while (frames.frames.length > 0) frames.nextFrame();
    expect(Buffer.concat(written).equals(Buffer.concat(pushed))).toBe(true);
  });

  test("a steady flood while the app is in view is written at most FRAME_BYTES a frame, however deep its queue (#560)", () => {
    const frames = manualFrames();
    const written: number[] = [];
    const pacer = new OutputPacer(
      (batch) => written.push(batch.byteLength),
      frames.frame,
      () => 0,
    );
    // The program keeps more than two frames' bytes queued: each frame, as much arrives as a frame writes, and more.
    pacer.push(bytes(64 * KIB));
    for (let frame = 0; frame < 20; frame += 1) {
      frames.nextFrame();
      pacer.push(bytes(20 * KIB));
    }
    expect(written).toHaveLength(20);
    expect(written.filter((size) => size > FRAME_BYTES)).toEqual([]);
  });

  test("coming back, what waited lands at once and the window in flight in a catch-up frame; then a flood is paced", () => {
    const frames = manualFrames();
    const timers = manualTimers();
    const written: number[] = [];
    const pacer = new OutputPacer((batch) => written.push(batch.byteLength), frames.frame, timers.now, timers.timer);
    pacer.setHidden(true);
    pacer.push(bytes(300 * KIB));
    pacer.setHidden(false);
    expect(written).toEqual([300 * KIB]);
    // The credit just returned lets the core send what the program wrote meanwhile.
    pacer.push(bytes(300 * KIB));
    frames.nextFrame();
    expect(written.slice(1)).toEqual([256 * KIB]);
    // The backlog is caught up: the flood that goes on is paced again.
    for (let frame = 0; frame < 10; frame += 1) {
      frames.nextFrame();
      pacer.push(bytes(20 * KIB));
    }
    expect(written.slice(2).filter((size) => size > FRAME_BYTES)).toEqual([]);
  });

  test("a queue at or under two frames' bytes is still paced a frame's bytes at a time", () => {
    const frames = manualFrames();
    const written: number[] = [];
    const pacer = new OutputPacer(
      (batch) => written.push(batch.byteLength),
      frames.frame,
      () => 0,
    );
    pacer.push(bytes(20 * KIB));
    frames.nextFrame();
    frames.nextFrame();
    expect(written).toEqual([FRAME_BYTES, 4 * KIB]);
  });
});

test("the unpaced window is the synchronized-output hold of the @wterm/dom that is installed (#1020)", async () => {
  const bundle = join(dirname(Bun.resolveSync("@wterm/dom", import.meta.dir)), "wterm.js");
  const hold = /\bSYNCHRONIZED_OUTPUT_TIMEOUT_MS = (\d+);/.exec(await Bun.file(bundle).text())?.[1];
  expect(hold).toBeDefined();
  expect(Number(hold)).toBe(SYNCHRONIZED_UNPACED_MS);
});
