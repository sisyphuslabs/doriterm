import type { Clock } from "../../endpoint/pty/clock.ts";
import type { ExitStatus, PtySink, PtySize, PtySpawner } from "../../endpoint/pty/spawner.ts";

type Timer = { readonly at: number; readonly fire: () => void };

/** A clock that moves only when a test calls advance(); waits() resolves once a wait is armed. */
export const virtualClock = () => {
  let now = 0;
  let timers: Timer[] = [];
  const armed: ((ms: number) => void)[] = [];
  const clock: Clock = {
    now: () => now,
    epochMs: () => 1_700_000_000_000 + now,
    wait: (change, ms) =>
      new Promise<void>((resolve) => {
        const timer = { at: now + ms, fire: resolve };
        timers.push(timer);
        void change.then(() => {
          timers = timers.filter((each) => each !== timer);
          resolve();
        });
        for (const seen of armed.splice(0)) seen(ms);
      }),
  };
  return {
    clock,
    /** Resolves with the duration of the next wait once it is armed: subscribe before acting. */
    waits: (): Promise<number> => new Promise((seen) => armed.push(seen)),
    advance: (ms: number): void => {
      now += ms;
      const due = timers.filter((each) => each.at <= now);
      timers = timers.filter((each) => each.at > now);
      for (const timer of due) timer.fire();
    },
  };
};

/** A spawner whose program is the test: it emits output, closes and exits on command. */
export const fakeSpawner = () => {
  const writes: Uint8Array[] = [];
  const sizes: PtySize[] = [];
  let sink: PtySink | undefined;
  let finish: (status: ExitStatus) => void = () => {};
  let kills = 0;
  let closes = 0;
  let onWrite: (bytes: Uint8Array) => void = () => {};
  const spawner: PtySpawner = (request, given) => {
    sink = given;
    sizes.push(request.size);
    return {
      pid: 4242,
      exited: new Promise<ExitStatus>((resolve) => {
        finish = resolve;
      }),
      write: (bytes) => {
        writes.push(bytes);
        onWrite(bytes);
      },
      resize: (size) => sizes.push(size),
      kill: () => {
        kills += 1;
        finish({ exitCode: null, signal: 9 });
      },
      close: () => {
        closes += 1;
      },
    };
  };
  const live = (): PtySink => {
    if (sink === undefined) throw new Error("nothing was spawned");
    return sink;
  };
  return {
    spawner,
    writes,
    sizes,
    emit: (text: string | Uint8Array): void =>
      live().data(typeof text === "string" ? new TextEncoder().encode(text) : text),
    closeOutput: (): void => live().closed(),
    exit: (status: ExitStatus): void => finish(status),
    echoWrites: (): void => {
      onWrite = (bytes) => live().data(bytes);
    },
    kills: (): number => kills,
    closes: (): number => closes,
  };
};
