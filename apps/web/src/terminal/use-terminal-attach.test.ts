import { afterAll, describe, expect, test } from "bun:test";
import { UnprovenLinks } from "../connection/wake.ts";
import { HeldInput, streamSink } from "./held-input.ts";
import { endLines, sessionLink } from "./session-link.test-support.ts";
import { OutputPacer } from "./output-pacer.ts";
import { REPLAY_CAP_MS } from "./replay-hold.ts";
import { replayOnAttach } from "./use-terminal-attach.ts";

afterAll(endLines);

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
    const link = sessionLink();
    const held = new HeldInput(
      new UnprovenLinks(),
      () => link,
      () => null,
    );
    held.send("\u001b[?62c", "answer");
    held.send("l");
    held.send("s");
    const out = stream(holds);
    held.drainTo(streamSink(out));
    expect(out.sent).toEqual(["automatic \u001b[?62c held=true", "typed l held=true", "typed s held=true"]);
    // The replay is not cut short: its paint is held until it settles, and the keys' echo comes behind it anyway.
    expect([holds, held.pending]).toEqual([[true], []]);
  });

  test("a terminal this page just started is not held: it has no history, so its first prompt is drawn as it arrives (#1928)", () => {
    const { pacer, holds, advance } = attaching(true);
    pacer.push(new Uint8Array(1024));
    advance(REPLAY_CAP_MS * 2);
    expect(holds).toEqual([]);
  });
});
