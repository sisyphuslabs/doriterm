import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { OutputPacer } from "./output-pacer.ts";
import { RemoteCopy } from "./remote-copy.ts";
import { SynchronizedUpdate } from "./synchronized-update.ts";

const ENCODER = new TextEncoder();
const SYNC_OPEN = ENCODER.encode("\u001b[?2026h");
const SYNC_CLOSE = ENCODER.encode("\u001b[?2026l");

function feedSynchronized(su: SynchronizedUpdate, chunk: Uint8Array): void {
  let offset = 0;
  while (offset < chunk.length) {
    const step = su.advance(chunk.subarray(offset));
    expect(step).toBeGreaterThan(0);
    offset += step;
  }
}

describe("terminal parsers and pacer property-based invariants", () => {
  test("RemoteCopy decodes arbitrary Unicode OSC 52 frames identically across any chunk split", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme", minLength: 1, maxLength: 80 }),
        fc.constantFrom("c;", ";"),
        fc.constantFrom("\u0007", "\u001b\\"),
        fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 16 }),
        (text, target, terminator, chunkSizes) => {
          const encoded = Buffer.from(text, "utf8").toString("base64");
          const raw = ENCODER.encode(`\u001b]52;${target}${encoded}${terminator}`);

          const singleCopy = new RemoteCopy();
          singleCopy.request(true);
          const single = singleCopy.read(raw);

          const chunkedCopy = new RemoteCopy();
          chunkedCopy.request(true);
          let chunked: { text: string; direct: boolean } | null = null;
          let offset = 0;
          let index = 0;
          while (offset < raw.length && chunked === null) {
            const size = chunkSizes[index % chunkSizes.length] ?? 1;
            index += 1;
            chunked = chunkedCopy.read(raw.subarray(offset, offset + size));
            offset += size;
          }

          return single !== null && chunked !== null && single.text === text && chunked.text === text;
        },
      ),
      { numRuns: 300 },
    );
  });

  test("RemoteCopy recovers from arbitrary ESC-heavy prefix noise before a valid OSC 52 frame", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(0x1b, 0x5d, 0x35, 0x32, 0x3b, 0x63, 0x5c, 0x07, 0x41, 0x00), {
          minLength: 0,
          maxLength: 20,
        }),
        fc.string({ minLength: 1, maxLength: 30 }),
        fc.constantFrom("\u0007", "\u001b\\"),
        (noiseBytes, text, terminator) => {
          const noise = new Uint8Array(noiseBytes);
          const probe = new RemoteCopy();
          probe.request(true);
          if (probe.read(noise) !== null) return true;

          const encoded = Buffer.from(text, "utf8").toString("base64");
          const frame = ENCODER.encode(`\u001b]52;c;${encoded}${terminator}`);
          const combined = new Uint8Array(noise.length + frame.length);
          combined.set(noise, 0);
          combined.set(frame, noise.length);

          const copy = new RemoteCopy();
          copy.request(true);
          const result = copy.read(combined);
          return result !== null && result.text === text;
        },
      ),
      { numRuns: 300 },
    );
  });

  test("SynchronizedUpdate preserves final open state and always advances across arbitrary chunk splits", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.constant("\u001b[?2026h"),
            fc.constant("\u001b[?2026l"),
            fc.constant("\u001b[?2026;1h"),
            fc.constant("\u001b[?1;2026h"),
            fc.constant("\u001b[?2026;1l"),
            fc.constant("\u001bc"),
            fc.string({ minLength: 0, maxLength: 10 }),
          ),
          { minLength: 1, maxLength: 24 },
        ),
        fc.array(fc.integer({ min: 1, max: 7 }), { minLength: 1, maxLength: 16 }),
        (parts, chunkSizes) => {
          const raw = ENCODER.encode(parts.join(""));
          const whole = new SynchronizedUpdate();
          feedSynchronized(whole, raw);

          const split = new SynchronizedUpdate();
          let offset = 0;
          let index = 0;
          while (offset < raw.length) {
            const size = chunkSizes[index % chunkSizes.length] ?? 1;
            index += 1;
            feedSynchronized(split, raw.subarray(offset, offset + size));
            offset += size;
          }
          return whole.open === split.open;
        },
      ),
      { numRuns: 400 },
    );
  });

  test("OutputPacer preserves exact byte order and credit conservation under interleaved frames, visibility, timers, and DECSET 2026", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.record({ op: fc.constant("push" as const), data: fc.uint8Array({ minLength: 1, maxLength: 4000 }) }),
            fc.record({ op: fc.constant("syncOpen" as const) }),
            fc.record({ op: fc.constant("syncClose" as const) }),
            fc.record({ op: fc.constant("frame" as const) }),
            fc.record({ op: fc.constant("vis" as const), visible: fc.boolean() }),
            fc.record({ op: fc.constant("hidden" as const), hidden: fc.boolean() }),
            fc.record({ op: fc.constant("tick" as const), ms: fc.integer({ min: 1, max: 300 }) }),
          ),
          { minLength: 1, maxLength: 35 },
        ),
        (ops) => {
          let now = 0;
          const frames: { run: () => void; cancelled: boolean }[] = [];
          const timers: { run: () => void; at: number; cancelled: boolean }[] = [];
          const written: number[] = [];
          const expected: number[] = [];
          let totalIn = 0;
          let totalCredited = 0;

          const pacer = new OutputPacer(
            (bytes) => {
              for (const byte of bytes) written.push(byte);
            },
            (run) => {
              const entry = { run, cancelled: false };
              frames.push(entry);
              return () => {
                entry.cancelled = true;
              };
            },
            () => now,
            (run, ms) => {
              const entry = { run, at: now + ms, cancelled: false };
              timers.push(entry);
              return () => {
                entry.cancelled = true;
              };
            },
          );

          for (const act of ops) {
            if (act.op === "push" || act.op === "syncOpen" || act.op === "syncClose") {
              const data = act.op === "syncOpen" ? SYNC_OPEN : act.op === "syncClose" ? SYNC_CLOSE : act.data;
              totalIn += data.length;
              for (const byte of data) expected.push(byte);
              pacer.push(data, (credited) => {
                totalCredited += credited;
              });
            } else if (act.op === "frame") {
              const next = frames.splice(0);
              for (const frame of next) {
                if (!frame.cancelled) frame.run();
              }
            } else if (act.op === "vis") {
              pacer.setVisible(act.visible);
            } else if (act.op === "hidden") {
              pacer.setHidden(act.hidden);
            } else {
              now += act.ms;
              const due = timers.filter((timer) => !timer.cancelled && timer.at <= now);
              for (const timer of due) {
                timer.cancelled = true;
                timer.run();
              }
            }
            if (totalCredited > written.length) return false;
          }

          pacer.setHidden(false);
          pacer.setVisible(true);
          for (let guard = 0; guard < 200; guard += 1) {
            now += 100;
            const due = timers.filter((timer) => !timer.cancelled && timer.at <= now);
            for (const timer of due) {
              timer.cancelled = true;
              timer.run();
            }
            const next = frames.splice(0);
            if (next.length === 0 && due.length === 0) break;
            for (const frame of next) {
              if (!frame.cancelled) frame.run();
            }
          }

          if (written.length !== expected.length || totalCredited !== totalIn) return false;
          for (let index = 0; index < expected.length; index += 1) {
            if (written[index] !== expected[index]) return false;
          }
          return true;
        },
      ),
      { numRuns: 200 },
    );
  });
});
