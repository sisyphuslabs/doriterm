import { describe, expect, test } from "bun:test";
import type { SizeControlNotice } from "@doriface/protocol";
import { CursorResets } from "./cursor-reset.ts";
import { OutputPacer, REPLAY_CAP_MS } from "./output-pacer.ts";
import { deliverOutput, flushWaiting, replayOnAttach, writeQueued, type WaitingEntry } from "./use-terminal-attach.ts";

/** A pacer on frames and timers that move only when the test says so, recording each hold of the paint. */
function attaching(fresh = false) {
  let now = 0;
  const due: { at: number; run: () => void }[] = [];
  const timer = (run: () => void, ms: number): (() => void) => {
    const entry = { at: now + ms, run };
    due.push(entry);
    return () => {
      const at = due.indexOf(entry);
      if (at !== -1) due.splice(at, 1);
    };
  };
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const next = due.filter((entry) => entry.at <= until).toSorted((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      due.splice(due.indexOf(next), 1);
      now = next.at;
      next.run();
    }
    now = until;
  };
  const holds: boolean[] = [];
  const pacer = new OutputPacer(
    () => undefined,
    () => () => undefined,
    () => now,
    timer,
  );
  replayOnAttach(pacer, { srtt: () => 300, hold: (held) => holds.push(held) }, fresh);
  return { pacer, holds, advance };
}

/** A stream recording each input as the replay's hold stood when it went, and how it went: typed or automatic. */
function stream(holds: readonly boolean[]) {
  const sent: string[] = [];
  const note = (how: string) => (data: string | Uint8Array) => {
    sent.push(`${how} ${String(data)} held=${String(holds.at(-1))}`);
    return true;
  };
  return { sent, write: note("typed"), writeAutomatic: note("automatic") };
}

describe("an attach's replay hold (D5)", () => {
  test("a view mounted anew holds its first paint too: its replay covers history, held the same way (#812)", () => {
    const { pacer, holds, advance } = attaching();
    expect(holds).toEqual([true]);
    pacer.push(new Uint8Array(64 * 1024));
    advance(REPLAY_CAP_MS * 2);
    expect(holds).toEqual([true, false]);
  });

  test("a reattach under output that never stops is held, then let go at the cap: hc marks no end of the replay", () => {
    const { pacer, holds, advance } = attaching();
    expect(holds).toEqual([true]);
    for (let at = 0; at < REPLAY_CAP_MS - 50; at += 50) {
      pacer.push(new Uint8Array(1024));
      advance(50);
    }
    pacer.push(new Uint8Array(1024));
    advance(49);
    expect(holds).toEqual([true]);
    advance(1);
    expect(holds).toEqual([true, false]);
  });

  test("what was typed while no stream was open goes to the new one in order, keys as typed and answers as automatic input", () => {
    const { holds } = attaching();
    const pending = [
      { data: "\u001b[?62c", person: false },
      { data: "l", person: true },
      { data: "s", person: true },
    ];
    const out = stream(holds);
    writeQueued(pending, out);
    expect(out.sent).toEqual(["automatic \u001b[?62c held=true", "typed l held=true", "typed s held=true"]);
    // The replay is not cut short: its paint is held until it settles, and the keys' echo comes behind it anyway.
    expect([holds, pending]).toEqual([[true], []]);
  });

  test("a terminal this page just started is not held: it has no history, so its first prompt is drawn as it arrives (#1928)", () => {
    const { pacer, holds, advance } = attaching(true);
    pacer.push(new Uint8Array(1024));
    advance(REPLAY_CAP_MS * 2);
    expect(holds).toEqual([]);
  });
});

describe("flushing queued catch-up output", () => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  test("feeds flushed waiting bytes once to clipboard and DSP on taller-view repaint and post-repaint live chunks", () => {
    const clipboardSeen: string[] = [];
    const dspSeen: string[] = [];
    const paced: string[] = [];
    const sized: SizeControlNotice[] = [];
    const events: string[] = [];
    let creditedTotal = 0;

    const notice: SizeControlNotice = { cols: 100, rows: 30, leads: true };
    const waiting: WaitingEntry[] = [
      { bytes: encoder.encode("repaint-1"), credited: true },
      { notice },
      { bytes: encoder.encode("repaint-2"), credited: true },
      { bytes: encoder.encode("\x1b]52;c;aGk=\x07"), credited: true },
      { bytes: encoder.encode('\x1b_dsp;q;{"q":"hello","v":[1]}\x1b\\'), credited: false },
    ];

    const resets = new CursorResets();
    const deliver = (bytes: Uint8Array, credited: boolean): void =>
      deliverOutput(bytes, credited, {
        clipboard: { read: (chunk) => clipboardSeen.push(decoder.decode(chunk)) },
        dsp: { read: (chunk) => dspSeen.push(decoder.decode(chunk)) },
        nativeSurfaces: true,
        resets,
        cursorShape: () => new Uint8Array(0),
        pacer: {
          push: (chunk, onWritten) => {
            paced.push(decoder.decode(chunk));
            onWritten?.(chunk.byteLength);
          },
        },
        credit: (count) => {
          creditedTotal += count;
        },
      });

    flushWaiting(waiting, 3, true, {
      begin: () => events.push("begin"),
      repaintAt: (paint) => {
        events.push("repaint:start");
        paint();
        events.push("repaint:end");
      },
      writePending: () => events.push("writePending"),
      sizeTo: (item) => {
        events.push("sizeTo");
        sized.push(item);
      },
      deliver,
    });

    const expected = ["repaint-1", "repaint-2", "\x1b]52;c;aGk=\x07", '\x1b_dsp;q;{"q":"hello","v":[1]}\x1b\\'];
    expect(clipboardSeen).toEqual(expected);
    expect(dspSeen).toEqual(expected);
    expect(paced).toEqual(expected);
    expect(sized).toEqual([notice]);
    expect(events).toEqual(["repaint:start", "begin", "writePending", "repaint:end", "sizeTo"]);
    expect(creditedTotal).toBe(encoder.encode('\x1b_dsp;q;{"q":"hello","v":[1]}\x1b\\').byteLength);
    expect(waiting).toEqual([]);
  });

  test("skips DSP read when native surfaces are disabled while still reading clipboard", () => {
    const clipboardSeen: string[] = [];
    const dspSeen: string[] = [];
    const waiting: WaitingEntry[] = [{ bytes: encoder.encode("live-bytes"), credited: false }];

    flushWaiting(waiting, 0, false, {
      begin: () => undefined,
      repaintAt: () => undefined,
      writePending: () => undefined,
      sizeTo: () => undefined,
      deliver: (bytes, credited) =>
        deliverOutput(bytes, credited, {
          clipboard: { read: (chunk) => clipboardSeen.push(decoder.decode(chunk)) },
          dsp: { read: (chunk) => dspSeen.push(decoder.decode(chunk)) },
          nativeSurfaces: false,
          resets: new CursorResets(),
          cursorShape: () => new Uint8Array(0),
          pacer: { push: () => undefined },
          credit: () => undefined,
        }),
    });

    expect(clipboardSeen).toEqual(["live-bytes"]);
    expect(dspSeen).toEqual([]);
  });
});
