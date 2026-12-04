import { describe, expect, test } from "bun:test";
import { chmod, mkdir, readdir, rm, utimes } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "../src/errors.ts";
import { fileJournal, type JournalClock } from "../src/journal.ts";
import { LOCK_BACKSTOP_MS, LOCK_WAIT_MS, type LockProcesses } from "../src/journal-lock.ts";
import { scratchDir } from "./support/scratch.ts";

const START = Date.UTC(2026, 10, 19);
const DEAD = 4_000_001;

const processes: LockProcesses = { pid: 7, host: "here", alive: (pid) => pid !== DEAD };

// A virtual clock: sleeping moves time forward and lets other sessions run, nothing waits.
const virtualClock = (at = START): JournalClock & { readonly slept: () => number } => {
  let now = at;
  let slept = 0;
  return {
    now: () => new Date(now),
    sleep: (ms) => {
      now += ms;
      slept += ms;
      return new Promise((resolve) => setImmediate(resolve));
    },
    slept: () => slept,
  };
};

const frozenAt = (at: number): JournalClock => ({
  now: () => new Date(at),
  sleep: () => new Promise((resolve) => setImmediate(resolve)),
});

const where = (): { readonly dir: string; readonly path: string } => {
  const dir = scratchDir();
  return { dir, path: join(dir, "journal.json") };
};

// What a session that died (or still runs) holding the lock or the guard leaves behind.
const leftOwner = (file: string, owner: { readonly pid: number; readonly at: number }) =>
  Bun.write(file, JSON.stringify({ token: `t-${owner.pid}`, host: "here", ...owner }));

const outcome = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "recorded",
    (error: unknown) => (hasCode(error, "journal") ? "journal" : String(error)),
  );

describe("a lock left behind", () => {
  test("a dead holder's lock is broken at once", async () => {
    const { dir, path } = where();
    await leftOwner(`${path}.lock`, { pid: DEAD, at: START });
    const clock = virtualClock();

    await fileJournal(path, clock, { processes }).record("local", "after", []);

    expect(clock.slept()).toBe(0);
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a running holder's lock is broken after the backstop, and the wait outlasts it", async () => {
    const { dir, path } = where();
    await leftOwner(`${path}.lock`, { pid: 99, at: START });
    const clock = virtualClock();

    await fileJournal(path, clock, { processes }).record("local", "after", []);

    expect(clock.slept()).toBeGreaterThan(LOCK_BACKSTOP_MS);
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a guard left by a dead breaker is cleared and the stale lock is still broken", async () => {
    const { dir, path } = where();
    await leftOwner(`${path}.lock`, { pid: DEAD, at: START });
    await leftOwner(`${path}.lock.break`, { pid: DEAD, at: START });
    const clock = virtualClock();

    await fileJournal(path, clock, { processes }).record("local", "after", []);

    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a guard held by a running breaker is waited out to the backstop", async () => {
    const { dir, path } = where();
    await leftOwner(`${path}.lock`, { pid: DEAD, at: START });
    await leftOwner(`${path}.lock.break`, { pid: 99, at: START });
    const clock = virtualClock();

    await fileJournal(path, clock, { processes }).record("local", "after", []);

    expect(clock.slept()).toBeGreaterThan(LOCK_BACKSTOP_MS);
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a lock that never ages is given up on as a journal error after the whole wait", async () => {
    const { path } = where();
    await leftOwner(`${path}.lock`, { pid: 99, at: START + 10 * LOCK_WAIT_MS });
    const clock = virtualClock();

    expect(await outcome(fileJournal(path, clock, { processes }).record("local", "x", []))).toBe(
      "journal",
    );
    expect(clock.slept()).toBeGreaterThanOrEqual(LOCK_WAIT_MS);
  });

  test("a whole wait looks at the lock tens of times, not thousands", async () => {
    const { path } = where();
    await leftOwner(`${path}.lock`, { pid: 99, at: START + 10 * LOCK_WAIT_MS });
    const clock = virtualClock();
    let looks = 0;
    const counting: JournalClock = {
      now: clock.now,
      sleep: (ms) => {
        looks += 1;
        return clock.sleep(ms);
      },
    };

    const kind = await outcome(fileJournal(path, counting, { processes }).record("local", "x", []));

    expect(kind).toBe("journal");
    expect(looks).toBeLessThan(100);
    expect(clock.slept()).toBeGreaterThanOrEqual(LOCK_WAIT_MS);
  });

  test("when the lock changes hands a waiter looks often again, as a newcomer would", async () => {
    const { path } = where();
    const lock = `${path}.lock`;
    await leftOwner(lock, { pid: 98, at: START });
    const clock = virtualClock();
    const pauses: number[] = [];
    const watching: JournalClock = {
      now: clock.now,
      sleep: async (ms) => {
        pauses.push(ms);
        if (pauses.length === 4) await leftOwner(lock, { pid: 99, at: START + 1 });
        if (pauses.length === 7) await rm(lock);
        return clock.sleep(ms);
      },
    };

    await fileJournal(path, watching, { processes }).record("local", "after", []);

    expect(pauses).toEqual([25, 50, 100, 200, 25, 50, 100]);
  });

  test("a stale lock is broken once, and every waiting session's change is kept", async () => {
    const { dir, path } = where();
    await leftOwner(`${path}.lock`, { pid: 99, at: START });
    const clock = frozenAt(START + LOCK_BACKSTOP_MS + 1);
    const sessions = Array.from({ length: 12 }, () => fileJournal(path, clock, { processes }));

    const settled = await Promise.allSettled(
      sessions.map((journal, index) => journal.record("local", `c${index}`, [])),
    );

    expect(settled.filter((each) => each.status === "rejected")).toEqual([]);
    const { done } = await fileJournal(path, clock).stacks("local");
    expect(done.map((entry) => entry.label).toSorted()).toEqual(
      Array.from({ length: 12 }, (_, index) => `c${index}`).toSorted(),
    );
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });
});

describe("what crashed sessions leave beside the journal", () => {
  test("leftovers older than the backstop are swept, younger ones are left to their owner", async () => {
    const { dir, path } = where();
    const old = [`${path}.lock.a1.new`, `${path}.lock.b2.stale`, `${path}.c3.new`];
    await Promise.all(old.map((file) => Bun.write(file, "{}")));
    await mkdir(`${path}.lock.d4.stale`);
    await Bun.write(`${path}.young.new`, "{}");
    const then = new Date(Date.now() - 2 * LOCK_BACKSTOP_MS);
    await Promise.all([...old, `${path}.lock.d4.stale`].map((file) => utimes(file, then, then)));

    await fileJournal(path, virtualClock(Date.now()), { processes }).record("local", "x", []);

    expect((await readdir(dir)).toSorted()).toEqual(["journal.json", "journal.json.young.new"]);
  });
});

describe("a clock that steps back while a session waits", () => {
  test("the wait still ends after LOCK_WAIT_MS of sleeps, as a journal error", async () => {
    const { path } = where();
    await leftOwner(`${path}.lock`, { pid: 99, at: START });
    let now = START;
    let slept = 0;
    let steppedBack = false;
    const stepping: JournalClock = {
      now: () => new Date(now),
      sleep: (ms) => {
        slept += ms;
        const stepsBack = !steppedBack && slept >= 1_000;
        steppedBack ||= stepsBack;
        now += stepsBack ? ms - 600_000 : ms;
        return new Promise((resolve) => setImmediate(resolve));
      },
    };

    expect(await outcome(fileJournal(path, stepping, { processes }).record("local", "x", []))).toBe(
      "journal",
    );
    expect(slept).toBe(LOCK_WAIT_MS);
  });
});

describe("a filesystem the journal cannot use", () => {
  const failure = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
      () => undefined,
      (error: unknown) => error,
    );

  test("one without hard links is a journal error that says so, and leaves nothing behind", async () => {
    const { dir, path } = where();
    const noLinks = {
      link: () =>
        Promise.reject(
          Object.assign(new Error("operation not supported, link"), {
            code: "ENOTSUP",
            syscall: "link",
          }),
        ),
    };

    const error = await failure(
      fileJournal(path, virtualClock(), { processes, files: noLinks }).record("local", "x", []),
    );

    expect(hasCode(error, "journal")).toBe(true);
    expect(error).toMatchObject({
      message: expect.stringContaining("ENOTSUP link"),
      hint: expect.stringContaining("hard links"),
    });
    expect(await readdir(dir)).toEqual([]);
  });

  test("an unreadable journal directory is a journal error, not a raw EACCES", async () => {
    const { dir, path } = where();
    await fileJournal(path, virtualClock(), { processes }).record("local", "x", []);
    await chmod(dir, 0o000);
    try {
      const error = await failure(fileJournal(path, virtualClock(), { processes }).stacks("local"));

      expect(hasCode(error, "journal")).toBe(true);
      expect(error).toMatchObject({ message: expect.stringContaining("EACCES") });
    } finally {
      await chmod(dir, 0o700);
    }
  });
});
