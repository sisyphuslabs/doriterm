import { afterEach, expect, jest, test } from "bun:test";
import { TerminalStream } from "@doriface/client";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { FrameDecoder, FrameKind, readCredit } from "@doriface/protocol";
import { GhosttyCore } from "@wterm/ghostty";
import { terminal } from "../roster/fake-core.test-support.ts";
import type { Backfill } from "./history-backfill.ts";
import { deliverOutput } from "./output-delivery.ts";
import { FRAME_BYTES } from "./catch-up.ts";
import { OutputPacer } from "./output-pacer.ts";
import { RepaintLines } from "./repaint-lines.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const start = "\x18\x1b[!p";
const end = "\x1b[?9001l";
const shape = "\x1b[1 q";

function channel(credits: number[]) {
  const frames = new FrameDecoder();
  return new TerminalStream(
    {
      sendBytes: (bytes) => {
        for (const frame of frames.push(bytes)) credits.push(readCredit(frame.payload));
      },
      send: () => undefined,
      sendClose: () => undefined,
      unregister: () => undefined,
      retireViewer: () => undefined,
    },
    { terminal: terminal("t1"), channel: 2, automatic_input: false, resize_notifications: false },
    false,
    false,
    true,
  );
}

/** The first notice already waits in the stream. The history reply, writes and the credit timer move independently. */
function opening(mode: "live" | "same" | "otherGrid") {
  const screen: string[] = [];
  const clipboard: string[] = [];
  const credits: number[] = [];
  const stream = channel(credits);
  const view: { current: TerminalStream | null; unmounted: boolean } = { current: stream, unmounted: false };
  const data = (text: string) => stream.frame({ channel: 2, kind: FrameKind.Data, payload: encoder.encode(text) });
  const size = (cols: number) =>
    stream.frame({ channel: 2, kind: FrameKind.SizeControl, payload: Uint8Array.of(cols, 0, 24, 0, 1) });
  size(80);
  let frame: (() => void) | undefined;
  const pacer = new OutputPacer(
    (bytes) => screen.push(decoder.decode(bytes)),
    (run) => {
      frame = run;
      return () => {
        frame = undefined;
      };
    },
  );
  const history = Promise.withResolvers<Backfill>();
  const repaint = new RepaintLines(stream.terminal, () => GhosttyCore.load({ wasmPath: ghosttyWasmUrl }));
  const delivery = deliverOutput(
    stream,
    {
      pacer,
      owns: () => !view.unmounted && (view.current === null || view.current === stream),
      open: () => view.current === stream,
      size: (notice) => screen.push(`size ${notice.cols}`),
      live: (bytes) => clipboard.push(decoder.decode(bytes)),
    },
    mode === "live"
      ? null
      : {
          history: history.promise,
          repaint,
          otherGrid: () => mode === "otherGrid",
          begin: (found) => screen.push(found.kind),
          repaintAt: (paint) => {
            screen.push("shrink");
            paint();
            screen.push("grow");
          },
        },
  );
  const reply = () => {
    history.resolve({ kind: "none" });
    return history.promise;
  };
  return {
    data,
    size,
    screen,
    clipboard,
    credits,
    pacer,
    reply,
    repaint,
    close: delivery.close,
    delivery,
    view,
    frame: () => frame?.(),
  };
}

afterEach(() => jest.useRealTimers());

test("a taller view waits for the split paint, grows before its suffix and defers only the paint's notices", async () => {
  const out = opening("otherGrid");
  const first = `${start}A\x1b[?90`;
  const last = "01lB";
  out.data(first);
  out.size(81);
  await out.reply();
  out.pacer.writePending();
  expect(out.screen).toEqual([]);
  out.data(last);
  out.size(82);
  out.data("C");
  await out.repaint.lines;
  jest.useFakeTimers();
  out.pacer.writePending();
  jest.advanceTimersByTime(1000);
  expect(out.credits).toEqual([first.length, last.length, 1]);
  expect(out.screen).toEqual([
    "shrink",
    "none",
    `${start}${shape}A${end}`,
    "grow",
    "size 80",
    "size 81",
    "B",
    "size 82",
    "C",
  ]);
  out.close();
});

test("without growth the grid notices stay between their original chunks, even mid-paint", async () => {
  const out = opening("same");
  out.data(`${start}A`);
  out.size(81);
  out.data(`${end}B`);
  await out.reply();
  out.pacer.writePending();
  expect(out.screen).toEqual(["none", "size 80", `${start}${shape}A`, "size 81", `${end}B`]);
  await out.repaint.lines;
  out.close();
});

test("only the paint's incoming frames get early credit, including their tail; only new live data reaches copy", async () => {
  const out = opening("same");
  out.data(start);
  out.data(`${end}B`);
  out.data("C");
  await out.repaint.lines;
  await out.reply();
  expect(out.credits).toEqual([start.length, end.length + 1]);
  jest.useFakeTimers();
  out.data("D");
  out.pacer.writePending();
  jest.advanceTimersByTime(1000);
  out.close();
  expect(out.credits).toEqual([start.length, end.length + 1, 2]);
  expect(out.clipboard).toEqual(["D"]);
});

test("a split live reset restores the cursor before a partial image and charges only wire bytes", () => {
  jest.useFakeTimers();
  const out = opening("live");
  const image = `\x1b_Ga=T;${"A".repeat(FRAME_BYTES)}`;
  out.data("\x1b[0");
  out.data(` q${image}`);
  out.frame();
  out.pacer.writePending();
  jest.advanceTimersByTime(1000);
  expect(out.screen.join("")).toEqual(`size 80\x1b[0 q${shape}${image}`);
  expect(out.credits).toEqual([5 + image.length]);
  out.close();
});

for (const exit of ["replaced", "unmounted", "closed"] as const) {
  test(`history finishing after the stream is ${exit} only draws for a mounted view without a replacement`, async () => {
    const out = opening("otherGrid");
    out.data(start);
    await out.reply();
    out.close();
    expect(out.repaint.reading).toBe(false);
    out.view.current = exit === "replaced" ? channel([]) : null;
    out.view.unmounted = exit === "unmounted";
    await out.repaint.lines;
    out.pacer.writePending();
    expect(out.screen).toEqual(exit === "closed" ? ["none", "size 80", `${start}${shape}`] : []);
  });
}

test("neither a replaced stream nor a stopped delivery gets late credit", () => {
  jest.useFakeTimers();
  const replaced = opening("live");
  const stopped = opening("live");
  for (const out of [replaced, stopped]) {
    out.data("X");
    out.pacer.writePending();
  }
  replaced.view.current = stopped.view.current;
  stopped.close();
  jest.advanceTimersByTime(1000);
  expect([replaced.credits, stopped.credits]).toEqual([[], []]);
  replaced.close();
});
