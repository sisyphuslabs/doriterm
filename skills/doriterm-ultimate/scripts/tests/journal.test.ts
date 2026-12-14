import { describe, expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "../src/errors.ts";
import { fileJournal, HISTORY_LIMIT, type JournalClock } from "../src/journal.ts";
import { handOverClock } from "./support/hand-over-clock.ts";
import { scratchDir } from "./support/scratch.ts";

const FROZEN_AT = Date.UTC(2026, 10, 19);

// Time stands still; a sleep only lets the other sessions run.
const frozen: JournalClock = {
  now: () => new Date(FROZEN_AT),
  sleep: () => new Promise((resolve) => setImmediate(resolve)),
};

const journalFile = (): { readonly dir: string; readonly path: string } => {
  const dir = scratchDir();
  return { dir, path: join(dir, "journal.json") };
};

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (hasCode(error, "journal") ? "journal" : String(error)),
  );

describe("the change journal", () => {
  test("changes recorded at the same moment by separate sessions are all kept", async () => {
    const { dir, path } = journalFile();
    const clock = handOverClock(path, FROZEN_AT);
    const sessions = Array.from({ length: 12 }, () => fileJournal(path, clock));

    await Promise.all(
      sessions.map((journal, index) => journal.record("local", `change ${index}`, [])),
    );

    const { done } = await fileJournal(path, frozen).stacks("local");
    expect(done.map((entry) => entry.label).toSorted()).toEqual(
      Array.from({ length: 12 }, (_, index) => `change ${index}`).toSorted(),
    );
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("sessions waiting behind a holder that is slow to write all get their turn (#3442)", async () => {
    const { dir, path } = journalFile();
    const clock = handOverClock(path, FROZEN_AT);
    let holding = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });
    const slow = fileJournal(path, clock, {
      // The holder's write takes many filesystem round trips, as a loaded disk makes it.
      beforeCommit: async () => {
        holding();
        for (let trip = 0; trip < 2_000; trip += 1) await stat(dir);
      },
    }).record("local", "slow", []);
    await held;

    await Promise.all([
      slow,
      ...Array.from({ length: 3 }, (_, index) =>
        fileJournal(path, clock).record("local", `waiter ${index}`, []),
      ),
    ]);

    const { done } = await fileJournal(path, frozen).stacks("local");
    expect(done.map((entry) => entry.label).toSorted()).toEqual([
      "slow",
      "waiter 0",
      "waiter 1",
      "waiter 2",
    ]);
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test(`only the last ${HISTORY_LIMIT} changes are kept`, async () => {
    const { path } = journalFile();
    const journal = fileJournal(path, frozen);

    for (let index = 0; index <= HISTORY_LIMIT; index += 1) {
      await journal.record("local", `change ${index}`, []);
    }

    const { done } = await journal.stacks("local");
    expect(done).toHaveLength(HISTORY_LIMIT);
    expect(done[0]?.label).toBe("change 1");
  });

  test("two machines keep separate histories in one file", async () => {
    const { path } = journalFile();
    const journal = fileJournal(path, frozen);

    await journal.record("local", "here", []);
    await journal.record("build", "there", []);
    const entry = await journal.record("local", "here again", []);
    await journal.markUndone("local", entry.id);

    expect((await journal.stacks("build")).done.map((each) => each.label)).toEqual(["there"]);
    expect(await journal.stacks("local")).toMatchObject({
      done: [{ label: "here" }],
      undone: [{ label: "here again" }],
    });
  });
});

describe("a journal that cannot be read", () => {
  const BROKEN = [
    ["truncated JSON", '{"local":{"done":[{"id":"a"'],
    ["a list at the top", "[]"],
    ["done that is not a list", '{"local":{"done":{}}}'],
    [
      "an entry with an op this SDK does not know",
      '{"build":{"done":[{"id":"a","at":"x","label":"zap","ops":[{"kind":"tab.zap"}]}]}}',
    ],
  ] as const;

  test.each(BROKEN)("%s is a journal error and the file is left as it was", async (_, body) => {
    const { path } = journalFile();
    await Bun.write(path, body);
    const journal = fileJournal(path, frozen);

    expect(await kindOf(journal.record("local", "new", []))).toBe("journal");
    expect(await kindOf(journal.stacks("local"))).toBe("journal");

    expect(await Bun.file(path).text()).toBe(body);
  });

  test("the error names the file so a person can move it aside", async () => {
    const { path } = journalFile();
    await Bun.write(path, "{");

    const message = await fileJournal(path, frozen)
      .stacks("local")
      .then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );

    expect(message).toContain(path);
  });
});
