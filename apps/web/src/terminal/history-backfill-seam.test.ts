import { describe, expect, test } from "bun:test";
import { catchUp } from "./history-backfill.ts";

const numbered = (from: number, to: number): string[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => `l-${from + index}`);

const ROWS = 26;
const screenAt = (last: number): string[] => numbered(last - ROWS + 1, last);
/** An agent's screen, its last rows drawn over with another `frame` at each read and at the repaint. */
const drawn = (last: number, frame: string): string[] => [...screenAt(last).slice(0, -3), frame, "> ", "status"];
/** The view left off with its first 180 lines in its history, the rest of them on its screen. */
const LEFT_OFF = { history: numbered(1, 180), screen: numbered(181, 206) };

/** What hc 0.1.23 answers for a terminal that has printed `all`: as its screen, the last lines written, one for each row. */
const answer = (all: readonly string[], lines: number) => ({
  text: (lines === 0 ? all.slice(-(ROWS + 1)) : all.slice(-(ROWS + 1 + lines))).join("\n"),
  complete: true,
  how: lines === 0 ? "screen" : "history",
});

/** A core that goes on printing: each read, its two calls together, finds it at the next of `moments` (last line printed). */
function printingCore(moments: readonly number[], screenOf: (last: number) => readonly string[] = screenAt) {
  let calls = 0;
  return {
    reads: () => calls / 2,
    call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => {
      const last = moments[Math.min(Math.floor(calls / 2), moments.length - 1)] ?? 0;
      calls += 1;
      return answer([...numbered(1, last - ROWS), ...screenOf(last)], lines);
    },
  };
}

const linesOf = (found: Awaited<ReturnType<typeof catchUp>>): readonly string[] =>
  "lines" in found ? found.lines : [];

/** What a reattach adds when the screen was painted at `painted`, and what follows it on the screen. */
async function joined(core: ReturnType<typeof printingCore>, painted: number) {
  const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(screenAt(painted)));
  return { kind: found.kind, lines: [...linesOf(found), ...screenAt(painted)] };
}

describe("a history read that crosses the repaint", () => {
  test.each([1, 2, 5, 26, 40, 400])(
    "lines printed after the read and before the paint are there, once: %i",
    async (between) => {
      const core = printingCore([400, 400 + between + 3]);
      expect(await joined(core, 400 + between)).toEqual({ kind: "recovered", lines: numbered(181, 400 + between) });
    },
  );

  test("so they are when the view's place took both reads to find", async () => {
    const core = printingCore([1_000, 1_000, 1_008]);
    expect(await joined(core, 1_005)).toEqual({ kind: "recovered", lines: numbered(181, 1_005) });
  });

  test("a read that shows the painted screen is not made again", async () => {
    const core = printingCore([400, 900]);
    expect(await joined(core, 400)).toEqual({ kind: "recovered", lines: numbered(181, 400) });
    expect(core.reads()).toBe(1);
  });

  test.each([1, 5, 26, 40])("a read newer than the paint gives each line once too: %i lines newer", async (later) => {
    const core = printingCore([400 + later, 420 + later]);
    expect(await joined(core, 400)).toEqual({ kind: "recovered", lines: numbered(181, 400) });
    expect(core.reads()).toBe(2);
  });

  // The cursor stands on an empty row under the painted lines, and more rows are empty after a clear.
  test.each([[26], [3], [1]])(
    "a paint of %i lines over empty rows loses none of the lines above them",
    async (painted) => {
      const cleared = [...numbered(1, 400), ...numbered(401, 400 + painted)];
      const core = {
        call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => answer(cleared, lines),
      };
      const repaint = Promise.resolve(cleared.slice(-painted));
      const found = await catchUp(core as never, "t1", LEFT_OFF, repaint);
      expect({ kind: found.kind, lines: linesOf(found) }).toEqual({ kind: "recovered", lines: numbered(181, 400) });
    },
  );

  // A build or a server that waits below its output. Its lines came a second time after every short break.
  test.each([false, true])(
    "a quiet terminal gets nothing at the next breaks (lines dropped before: %p)",
    async (dropped) => {
      const all = numbered(1, 200);
      const core = {
        call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => ({
          ...answer(all, lines),
          complete: !dropped || lines === 0,
        }),
      };
      const view = { history: all.slice(0, -ROWS), screen: all.slice(-ROWS) };
      const found = await catchUp(core as never, "t1", view, Promise.resolve(view.screen));
      expect(found).toEqual({ kind: "none" });
    },
  );

  test("when the rows of the repaint were erased since, no line above them is cut", async () => {
    // A program that shows one round at a time and starts the next one between the paint and the second read.
    const before = numbered(1, 400);
    const round = numbered(2_001, 2_020);
    const reads = [
      [...before, ...round.slice(0, 10)],
      [...before, "next"],
    ];
    let calls = 0;
    const core = {
      call: async (_method: "terminal.read", { lines }: { readonly lines: number }) =>
        answer(reads[Math.min(Math.floor(calls++ / 2), 1)] ?? [], lines),
    };
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(round));
    expect(linesOf(found).slice(0, 220)).toEqual(numbered(181, 400));
  });

  test("output that begins between the read and the paint is there too", async () => {
    const core = printingCore([206, 212]);
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(screenAt(211)));
    expect([...linesOf(found), ...screenAt(211)]).toEqual(numbered(181, 211));
    expect(found.kind).toBe("recovered");
  });

  /** An agent at work: the last rows of its screen are drawn over all the time, and it prints on. */
  test.each([0, 1, 5, 20])(
    "a screen whose last rows are drawn over loses nothing and shows nothing twice: %i lines on",
    async (on) => {
      const core = printingCore([400, 402 + on], (last) => drawn(last, last === 400 ? "frame 1" : "frame 3"));
      const painted = drawn(400 + on, "frame 2");
      const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(painted));
      expect({ kind: found.kind, lines: linesOf(found) }).toEqual({
        kind: "recovered",
        lines: numbered(181, 374 + on),
      });
    },
  );

  test("the heading of an earlier round is not taken for its first rows when those are drawn over", async () => {
    const heading = ["Build", "Config", "Compile", "Link", "Test"];
    const printed = [...heading, ...numbered(1, 300), ...heading, ...numbered(301, 325)];
    const drawnOver = [...printed.slice(0, 305), "Build again", ...printed.slice(306)];
    let calls = 0;
    const core = {
      call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => {
        // The first read is older than the repaint, whose first row the program then draws over.
        const all = Math.floor(calls++ / 2) === 0 ? printed.slice(0, 300) : [...drawnOver, ...numbered(326, 330)];
        return answer(all, lines);
      },
    };
    const repaint = [...heading, ...numbered(301, 321)];
    const view = { history: printed.slice(0, 60), screen: printed.slice(60, 86) };
    const found = await catchUp(core as never, "t1", view, Promise.resolve(repaint));
    // Nothing is cut. The repaint's place is not known then, so what it shows can come twice.
    expect(found.kind).toBe("recovered");
    expect(linesOf(found).slice(0, 245)).toEqual(printed.slice(60, 305));
  });

  test("an earlier print of the same view is not taken for it, though more of that one is alike", async () => {
    const view = numbered(2_001, 2_023);
    const gap = numbered(1_000, 1_039);
    const printed = [...numbered(1, 206), ...view, "working", ">", "0 tokens", ...gap];
    let calls = 0;
    const core = {
      call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => {
        const newer = Math.floor(calls++ / 2) > 0;
        return answer(
          newer ? [...printed, ...view, "done", "> next", "12 tokens"] : [...printed, ...numbered(5_000, 5_020)],
          lines,
        );
      },
    };
    const repaint = [...view, "working", ">", "9 tokens"];
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(repaint));
    expect({ kind: found.kind, lines: linesOf(found) }).toEqual({ kind: "recovered", lines: printed.slice(180) });
  });

  test("its first rows are not taken for a heading that came before", async () => {
    // Read before the repaint was taken, the core shows the heading of one round; the repaint begins with the next one's.
    const heading = ["Build", "Config", "Compile", "Link", "Test"];
    const rounds = (count: number) =>
      Array.from({ length: count }, (_, at) => [...heading, ...numbered(at * 100, at * 100 + 60)]).flat();
    const reads = [rounds(1), rounds(2)];
    let calls = 0;
    const core = {
      call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => {
        const printed = reads[Math.min(Math.floor(calls / 2), 1)] ?? [];
        calls += 1;
        return answer(printed, lines);
      },
    };
    const repaint = [...heading, ...numbered(100, 119), "frame 7"];
    const view = { history: rounds(1).slice(0, 1), screen: rounds(1).slice(1, 20) };
    const found = await catchUp(core as never, "t1", view, Promise.resolve(repaint));
    expect({ kind: found.kind, lines: linesOf(found) }).toEqual({ kind: "recovered", lines: rounds(1).slice(1) });
  });

  test("a screen whose first row is drawn over is read once more, loses nothing and is not said to", async () => {
    // A program that keeps a status line on its screen: the paint never looks like a read.
    const core = printingCore([400, 401, 402, 403], (last) => ["working", ...screenAt(last).slice(1)]);
    const painted = ["still working", ...screenAt(400).slice(1)];
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(painted));
    expect(found.kind).toBe("recovered");
    expect(linesOf(found).slice(0, 194)).toEqual(numbered(181, 374));
    expect(core.reads()).toBe(2);
  });

  test("when the core cannot be read a second time, what was read is added and lines are said to be missing", async () => {
    const core = printingCore([400]);
    let reads = 0;
    const once = {
      call: async (method: "terminal.read", params: { readonly lines: number }) => {
        reads += 1;
        if (reads > 2) throw new Error("closed");
        return core.call(method, params);
      },
    };
    const found = await catchUp(once as never, "t1", LEFT_OFF, Promise.resolve(screenAt(410)));
    expect(found).toEqual({ kind: "gap", lines: numbered(181, 373) });
  });
});
