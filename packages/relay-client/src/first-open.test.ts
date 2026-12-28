import { describe, expect, test } from "bun:test";
import { type Entrant, raceFirstOpen } from "./first-open.ts";

const GRACE_MS = 150;

/** Lets every pending promise reaction run: the macrotask comes only after the microtask queue is empty. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A fake relay socket: the test says when it opens and whether the relay lets it in. */
class FakeSocket {
  readonly #opened = Promise.withResolvers<FakeSocket>();
  readonly #admitted = Promise.withResolvers<boolean>();
  closed = false;

  open(): void {
    this.#opened.resolve(this);
  }

  letIn(): void {
    this.open();
    this.#admitted.resolve(true);
  }

  refuse(): void {
    this.open();
    this.#admitted.resolve(false);
  }

  fail(error: Error): void {
    this.#opened.reject(error);
  }

  get entrant(): Entrant<FakeSocket> {
    return {
      opened: this.#opened.promise,
      admitted: () => this.#admitted.promise,
      discard: () => {
        this.closed = true;
      },
    };
  }
}

function race(count: number, signal?: AbortSignal) {
  const sockets = Array.from({ length: count }, () => new FakeSocket());
  const timers: { readonly ms: number; readonly run: () => void }[] = [];
  const result: { winner?: number; error?: unknown } = {};
  raceFirstOpen(
    sockets.map((socket) => socket.entrant),
    {
      graceMs: GRACE_MS,
      signal,
      after: (ms, run) => {
        const timer = { ms, run };
        timers.push(timer);
        return () => void timers.splice(timers.indexOf(timer), 1);
      },
    },
  ).then(
    (winner) => Object.assign(result, { winner: sockets.indexOf(winner) }),
    (error: unknown) => Object.assign(result, { error }),
  );
  return { sockets, timers, result, closed: () => sockets.map((socket) => socket.closed) };
}

describe("best-of-N relay dial: the first socket to open", () => {
  test("is kept as soon as it is let in; the open ones are closed, and so is one that opens afterwards", async () => {
    const { sockets, timers, result, closed } = race(3);
    sockets[0]?.open();
    sockets[1]?.letIn();
    await settled();
    expect(result).toEqual({ winner: 1 });
    expect(closed()).toEqual([true, false, false]);
    sockets[2]?.letIn();
    await settled();
    expect(closed()).toEqual([true, false, true]);
    expect(timers).toEqual([]);
  });

  test("does not win when it was opened only to be refused: the next one let in does", async () => {
    const { sockets, timers, result, closed } = race(3);
    sockets[0]?.refuse();
    await settled();
    expect(result).toEqual({});
    sockets[2]?.letIn();
    await settled();
    expect(result).toEqual({ winner: 2 });
    expect(closed()).toEqual([true, false, false]);
    expect(timers).toEqual([]);
  });

  test("is left out when it fails to open", async () => {
    const { sockets, result } = race(2);
    sockets[0]?.fail(new Error("unreachable"));
    await settled();
    sockets[1]?.letIn();
    await settled();
    expect(result).toEqual({ winner: 1 });
  });
});

describe("best-of-N relay dial: no socket let in", () => {
  test("the first refused socket is kept once every other one is out, so the caller reads its close code", async () => {
    const { sockets, result, closed } = race(3);
    sockets[1]?.refuse();
    await settled();
    sockets[0]?.refuse();
    sockets[2]?.fail(new Error("unreachable"));
    await settled();
    expect(result).toEqual({ winner: 1 });
    expect(closed()).toEqual([true, false, false]);
  });

  test("a refusal waits at most the grace for a socket that never opens (#1437)", async () => {
    const { sockets, timers, result } = race(2);
    sockets[0]?.refuse();
    await settled();
    expect(result).toEqual({});
    expect(timers.map(({ ms }) => ms)).toEqual([GRACE_MS]);
    timers[0]?.run();
    await settled();
    expect(result).toEqual({ winner: 0 });
    sockets[1]?.open();
    await settled();
    expect(sockets[1]?.closed).toBe(true);
  });

  test("when every socket fails to open, the first one's error is the dial's", async () => {
    const { sockets, result } = race(2);
    sockets[1]?.fail(new Error("second"));
    sockets[0]?.fail(new Error("first"));
    await settled();
    expect(String(result.error)).toBe("Error: first");
  });
});

test("cancelling rejects with the caller's reason and closes every socket, including one that opens afterwards", async () => {
  const cancelled = new AbortController();
  const { sockets, result, closed } = race(2, cancelled.signal);
  sockets[0]?.open();
  await settled();
  cancelled.abort(new Error("the person closed the tab"));
  await settled();
  expect(String(result.error)).toBe("Error: the person closed the tab");
  sockets[1]?.letIn();
  await settled();
  expect(closed()).toEqual([true, true]);
});
