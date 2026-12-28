import { describe, expect, test } from "bun:test";
import { SendWindow } from "./send-window.ts";
import {
  CREDIT_STEP_BYTES,
  decodeMux,
  encodeCredit,
  encodeCreditText,
  MuxError,
  MuxType,
  parseCreditText,
} from "./wire/index.ts";

describe("credit wire", () => {
  test("CREDIT is a u32 LE byte count for one session", () => {
    expect(decodeMux(encodeCredit(7, 65_536))).toEqual({ type: MuxType.Credit, sessionId: 7, bytes: 65_536 });
    expect(() => decodeMux(new Uint8Array([MuxType.Credit, 7, 0, 0, 0, 1, 0]))).toThrow(MuxError);
    expect(() => encodeCredit(7, -1)).toThrow(MuxError);
  });

  test("the client's c:<n> text parses and nothing else", () => {
    expect(parseCreditText(encodeCreditText(0))).toBe(0);
    expect(parseCreditText("c:65536")).toBe(65_536);
    for (const bad of ["c:", "c:-1", "c:01", "a:5", "c:5 ", "c:99999999999"])
      expect(parseCreditText(bad)).toBeUndefined();
  });
});

function sendsOf(window: SendWindow): number[] {
  const sent: number[] = [];
  for (const size of [300, 300, 300])
    window.admit(
      size,
      () => sent.push(size),
      () => {},
    );
  return sent;
}

/** A window of one credit step plus 100 bytes, after a send of `inFlight` bytes: whether a 200-byte send goes too. */
function sendAt(inFlight: number): number[] {
  const window = new SendWindow(CREDIT_STEP_BYTES + 100, CREDIT_STEP_BYTES);
  window.credit(0);
  const sent: number[] = [];
  window.admit(
    inFlight,
    () => sent.push(inFlight),
    () => {},
  );
  window.admit(
    200,
    () => sent.push(200),
    () => {},
  );
  return sent;
}

function fakeClock(): { readonly now: () => number; readonly set: (ms: number) => void } {
  let at = 0;
  return {
    now: () => at,
    set: (ms) => {
      at = ms;
    },
  };
}

describe("SendWindow", () => {
  test("everything goes at once until the far side first grants credit", () => {
    expect(sendsOf(new SendWindow(500, 1))).toEqual([300, 300, 300]);
  });

  test("sends before credit is enforced never count as stalls", () => {
    const clock = fakeClock();
    const window = new SendWindow(100, 10, clock.now);
    const sent: number[] = [];
    window.admit(
      300,
      () => sent.push(300),
      () => {},
    );
    window.admit(
      300,
      () => sent.push(300),
      () => {},
    );
    clock.set(1_000);
    expect(sent).toEqual([300, 300]);
    expect(window.stalls).toEqual({ count: 0, totalMs: 0, longestMs: 0 });
    window.credit(0);
    window.admit(
      200,
      () => sent.push(200),
      () => {},
    );
    expect(sent).toEqual([300, 300]);
    expect(window.stalls.count).toBe(1);
  });

  test("a window that never holds a send back counts no stall", () => {
    const clock = fakeClock();
    const window = new SendWindow(500, 1, clock.now);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      200,
      () => sent.push(200),
      () => {},
    );
    window.admit(
      200,
      () => sent.push(200),
      () => {},
    );
    clock.set(50);
    expect(sent).toEqual([200, 200]);
    expect(window.stalls).toEqual({ count: 0, totalMs: 0, longestMs: 0 });
  });

  test("one stall is timed from the queue becoming non-empty until it empties again", () => {
    const clock = fakeClock();
    const window = new SendWindow(500, 1, clock.now);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      500,
      () => sent.push(500),
      () => {},
    );
    clock.set(10);
    window.admit(
      100,
      () => sent.push(100),
      () => {},
    );
    expect(sent).toEqual([500]);
    expect(window.stalls).toEqual({ count: 1, totalMs: 0, longestMs: 0 });
    clock.set(130);
    expect(window.credit(100)).toBe(true);
    expect(sent).toEqual([500, 100]);
    expect(window.stalls).toEqual({ count: 1, totalMs: 120, longestMs: 120 });
    clock.set(500);
    expect(window.credit(500)).toBe(true);
    expect(window.stalls).toEqual({ count: 1, totalMs: 120, longestMs: 120 });
  });

  test("one stall holding three sends counts once and ends when the last one goes", () => {
    const clock = fakeClock();
    const window = new SendWindow(500, 1, clock.now);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      500,
      () => {},
      () => {},
    );
    clock.set(5);
    for (const size of [100, 100, 100])
      window.admit(
        size,
        () => sent.push(size),
        () => {},
      );
    expect(sent).toEqual([]);
    expect(window.stalls.count).toBe(1);
    clock.set(25);
    window.credit(200);
    expect(sent).toEqual([100, 100]);
    expect(window.stalls).toEqual({ count: 1, totalMs: 0, longestMs: 0 });
    clock.set(35);
    window.credit(200);
    expect(sent).toEqual([100, 100, 100]);
    expect(window.stalls).toEqual({ count: 1, totalMs: 30, longestMs: 30 });
  });

  test("two separate stalls are timed apart, the longest kept", () => {
    const clock = fakeClock();
    const window = new SendWindow(500, 1, clock.now);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      500,
      () => {},
      () => {},
    );
    clock.set(10);
    window.admit(
      100,
      () => sent.push(100),
      () => {},
    );
    clock.set(30);
    window.credit(100);
    clock.set(50);
    window.admit(
      200,
      () => sent.push(200),
      () => {},
    );
    clock.set(90);
    window.credit(200);
    expect(sent).toEqual([100, 200]);
    expect(window.stalls).toEqual({ count: 2, totalMs: 60, longestMs: 40 });
  });

  test("a dropped window ends and times its stall, and a later drop adds nothing", () => {
    const clock = fakeClock();
    const window = new SendWindow(500, 1, clock.now);
    window.credit(0);
    window.admit(
      500,
      () => {},
      () => {},
    );
    clock.set(10);
    const failed: string[] = [];
    window.admit(
      100,
      () => {},
      (error) => failed.push(error.message),
    );
    clock.set(60);
    window.drop(new Error("closed"));
    expect(failed).toEqual(["closed"]);
    expect(window.stalls).toEqual({ count: 1, totalMs: 50, longestMs: 50 });
    clock.set(1_000);
    window.drop(new Error("closed again"));
    expect(window.stalls).toEqual({ count: 1, totalMs: 50, longestMs: 50 });
  });

  test("once credit flows, sends wait past the window and go in order as credit returns", () => {
    const window = new SendWindow(500, 1);
    expect(window.credit(0)).toBe(true);
    const sent = sendsOf(window);
    expect(sent).toEqual([300]);
    expect(window.credit(99)).toBe(true);
    expect(sent).toEqual([300]);
    expect(window.credit(1)).toBe(true);
    expect(sent).toEqual([300, 300]);
    expect(window.credit(299)).toBe(true);
    expect(sent).toEqual([300, 300]);
    expect(window.credit(1)).toBe(true);
    expect(sent).toEqual([300, 300, 300]);
  });

  test("a residue below the 64 KiB credit step never holds back a message, even one bigger than the window", () => {
    const window = new SendWindow(500, 64);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      63,
      () => sent.push(63),
      () => {},
    );
    window.admit(
      600,
      () => sent.push(600),
      () => {},
    );
    expect(sent).toEqual([63, 600]);
    window.admit(
      10,
      () => sent.push(10),
      () => {},
    );
    expect(sent).toEqual([63, 600]);
  });

  test("the residue edge is exclusive: at one credit step in flight a send past the window waits, one byte less it goes", () => {
    expect(sendAt(CREDIT_STEP_BYTES)).toEqual([CREDIT_STEP_BYTES]);
    expect(sendAt(CREDIT_STEP_BYTES - 1)).toEqual([CREDIT_STEP_BYTES - 1, 200]);
  });

  test("a send bigger than the window goes once nothing is in flight", () => {
    const window = new SendWindow(100, 1);
    window.credit(0);
    const sent: number[] = [];
    window.admit(
      250,
      () => sent.push(250),
      () => {},
    );
    expect(sent).toEqual([250]);
  });

  test("credit for more than is in flight is refused", () => {
    const window = new SendWindow(500, 1);
    window.admit(
      10,
      () => {},
      () => {},
    );
    expect(window.credit(11)).toBe(false);
  });

  test("drained resolves once the waiting sends went; drop fails them instead", async () => {
    const window = new SendWindow(100, 1);
    window.credit(0);
    const failed: string[] = [];
    window.admit(
      100,
      () => {},
      () => failed.push("first"),
    );
    window.admit(
      100,
      () => {},
      (error) => failed.push(error.message),
    );
    const drained = window.drained();
    const early = await Promise.race([drained.then(() => "drained"), Promise.resolve("waiting")]);
    expect(early).toBe("waiting");
    window.credit(100);
    await drained;
    window.admit(
      100,
      () => {},
      (error) => failed.push(error.message),
    );
    window.drop(new Error("closed"));
    expect(failed).toEqual(["closed"]);
  });
});
