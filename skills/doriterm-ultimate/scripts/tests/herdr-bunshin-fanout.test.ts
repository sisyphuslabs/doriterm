import { describe, expect, test } from "bun:test";
import {
  BunshinSessionError,
  FanoutDuplicateTargetError,
  FanoutOptionsError,
  FanoutTimeoutError,
} from "../src/bunshin/errors.ts";
import type { Schedule } from "../src/bunshin/fanout.ts";
import { localCore, type Seat } from "./support/local-core.ts";

const causeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    (value) => value,
    (error: unknown) => (error instanceof BunshinSessionError ? error.cause : error),
  );

describe("fanout", () => {
  const fleet = (
    seats: readonly Seat[] = [{ name: "a" }, { name: "b" }, { name: "off", state: "unreachable" }],
  ) => {
    const timers: (() => void)[] = [];
    const armed = Promise.withResolvers<void>();
    const schedule: Schedule = (_ms, fire) => {
      timers.push(fire);
      armed.resolve();
      return () => undefined;
    };
    return { core: localCore(seats, {}, { schedule }), timers, armed: armed.promise };
  };

  test("offline machines are skipped with a reason and a throwing callback is one rejection", async () => {
    const { bunshin } = fleet().core;

    const result = await bunshin.machines.fanout("all", async (machine) => {
      if (machine.alias === "b") throw new Error("boom");
      return (await machine.exec("echo $HOME")).stdout.trim().split("/").at(-1);
    });

    expect(result.fulfilled.map(({ machine, value }) => [machine, value])).toEqual([
      ["Self-Host", "self"],
      ["a", "a"],
    ]);
    expect(result.rejected.map(({ machine, error }) => [machine, error.message])).toEqual([
      ["b", "boom"],
    ]);
    expect(result.skipped).toEqual([{ machine: "off", reason: "offline" }]);
  });

  test("a callback past its deadline is a FanoutTimeoutError, whatever it does after", async () => {
    const { core, timers, armed } = fleet();
    let signal: AbortSignal | undefined;

    const outcome = core.bunshin.machines.fanout(
      ["a"],
      (_machine, context) => {
        signal = context.signal;
        return new Promise<never>((_, stop) => {
          context.signal.addEventListener("abort", () => stop(new Error("stopped late")));
        });
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    for (const fire of timers) fire();
    const result = await outcome;

    expect(result.rejected.map(({ error }) => error)).toEqual([
      new FanoutTimeoutError("a", "core-a", "timeoutSeconds 0.1"),
    ]);
    expect(result.rejected[0]?.error).toBeInstanceOf(FanoutTimeoutError);
    expect(signal?.aborted).toBe(true);
  });

  test("options are checked as bunshin checks them, before any callback runs", async () => {
    const { bunshin } = fleet().core;
    let ran = 0;
    const work = () => Promise.resolve((ran += 1));

    const refusals = await Promise.all(
      [
        { concurrency: 0.5 },
        { concurrency: 0 },
        { concurrency: Number.NaN },
        { timeoutSeconds: 0 },
        { timeoutSeconds: Number.POSITIVE_INFINITY },
        { dedup: JSON.parse('"bogus"') },
        { tag: "gpu" },
      ].map((options) => causeOf(bunshin.machines.fanout(["a"], work, options))),
    );

    expect(refusals.every((cause) => cause instanceof FanoutOptionsError)).toBe(true);
    expect(String(refusals[0])).toContain("positive integer or Infinity (got 0.5)");
    expect(ran).toBe(0);
  });

  test("by default every target runs at once (bunshin's concurrency is Infinity)", async () => {
    const names = Array.from({ length: 20 }, (_, index) => `m${index}`);
    const { bunshin } = fleet(names.map((name) => ({ name }))).core;
    const all = Promise.withResolvers<void>();
    let running = 0;

    await bunshin.machines.fanout(names, async () => {
      running += 1;
      if (running === names.length) all.resolve();
      await all.promise;
    });

    expect(running).toBe(20);
  });

  test("duplicates follow the dedup mode, with bunshin's result keys and error", async () => {
    const { bunshin } = fleet().core;
    const run = (mode: "none" | "first") =>
      bunshin.machines.fanout(["a", "a", "b"], () => Promise.resolve(1), { dedup: mode });

    const first = await run("first");
    const rejected = await causeOf(
      bunshin.machines.fanout(["a", "a"], () => Promise.resolve(1), { dedup: "reject" }),
    );

    expect((await bunshin.machines.fanout(["a", "b"], () => Promise.resolve(1))).skipped).toEqual(
      [],
    );
    expect((await run("none")).fulfilled).toHaveLength(3);
    expect([first.fulfilled.length, first.skipped]).toEqual([
      2,
      [{ machine: "a", reason: "duplicate" }],
    ]);
    expect(rejected).toBeInstanceOf(FanoutDuplicateTargetError);
    expect(String(rejected)).toContain("contains machine core-a (a) more than once");
  });

  test("with cancelOnTimeout: false a lane waits for timed-out work before the next target", async () => {
    const { core, timers, armed } = fleet([{ name: "a" }, { name: "b" }]);
    const held = Promise.withResolvers<void>();
    const order: string[] = [];

    const outcome = core.bunshin.machines.fanout(
      ["a", "b"],
      async (machine) => {
        order.push(`start ${machine.alias}`);
        if (machine.alias === "a") await held.promise;
        order.push(`end ${machine.alias}`);
      },
      { concurrency: 1, timeoutSeconds: 0.1, cancelOnTimeout: false },
    );
    await armed;
    timers[0]?.();
    await new Promise<void>((turn) => setImmediate(turn));
    order.push("released a");
    held.resolve();
    const result = await outcome;

    expect(order).toEqual(["start a", "released a", "end a", "start b", "end b"]);
    expect(result.rejected.map(({ error }) => error)).toEqual([
      new FanoutTimeoutError("a", "core-a", "timeoutSeconds 0.1"),
    ]);
    expect(result.fulfilled.map(({ machine }) => machine)).toEqual(["b"]);
  });

  test("by default (cancelOnTimeout: true) the fanout settles at the deadline and aborts the signal", async () => {
    const { core, timers, armed } = fleet([{ name: "a" }, { name: "b" }]);
    const held = Promise.withResolvers<void>();
    const order: string[] = [];
    let signal: AbortSignal | undefined;

    const outcome = core.bunshin.machines.fanout(
      ["a", "b"],
      async (machine, context) => {
        order.push(`start ${machine.alias}`);
        if (machine.alias === "a") {
          signal = context.signal;
          await held.promise;
        }
      },
      { concurrency: 1, timeoutSeconds: 0.1 },
    );
    await armed;
    timers[0]?.();
    const result = await outcome;
    held.resolve();

    expect([order, signal?.aborted]).toEqual([["start a", "start b"], true]);
    expect(result.rejected.map(({ error }) => error)).toEqual([
      new FanoutTimeoutError("a", "core-a", "timeoutSeconds 0.1"),
    ]);
  });

  test("cancelOnTimeout must be a boolean, as bunshin checks it", async () => {
    const { bunshin } = fleet().core;
    const run = (cancelOnTimeout: unknown) =>
      causeOf(
        bunshin.machines.fanout(
          ["a"],
          () => Promise.resolve(1),
          JSON.parse(JSON.stringify({ cancelOnTimeout })),
        ),
      );

    expect(await run("yes")).toBeInstanceOf(FanoutOptionsError);
    expect(await run(true)).toMatchObject({ fulfilled: [{ value: 1 }] });
    expect(await run(false)).toMatchObject({ fulfilled: [{ value: 1 }] });
  });

  test("after the deadline the callback's machine refuses new calls; the machine itself is not bound", async () => {
    const { core, timers, armed } = fleet([{ name: "a" }]);
    const target = await core.bunshin.machines.get("a");
    const held = Promise.withResolvers<void>();
    const late = Promise.withResolvers<unknown>();

    const result = core.bunshin.machines.fanout(
      [target],
      async (machine) => {
        await held.promise;
        const said = await machine.exec("echo late > late.txt").catch((error: unknown) => error);
        late.resolve(said);
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    timers[0]?.();
    const settled = await result;
    held.resolve();
    const refused = await late.promise;
    const after = await target.exec("test -e late.txt && echo there || echo absent");

    expect(settled.rejected.map(({ error }) => error.name)).toEqual(["FanoutTimeoutError"]);
    expect(refused instanceof DOMException ? refused.name : refused).toBe("AbortError");
    expect(after.stdout).toBe("absent\n");
  });
});
