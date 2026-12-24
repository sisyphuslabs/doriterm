import { describe, expect, test } from "bun:test";
import { link, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "../src/errors.ts";
import { fileJournal, type JournalClock } from "../src/journal.ts";
import { LOCK_BACKSTOP_MS, withLock, type LockProcesses } from "../src/journal-lock.ts";
import { isRaw, parseJson } from "../src/json.ts";
import { scratchDir } from "./support/scratch.ts";

const START = Date.UTC(2026, 10, 19);
const processes: LockProcesses = { pid: 7, host: "here", alive: () => true };

const frozenAt = (at: number): JournalClock => ({
  now: () => new Date(at),
  sleep: () => new Promise((resolve) => setImmediate(resolve)),
});

// A session whose clock runs past the backstop judges every lock taken at START stale.
const later = frozenAt(START + LOCK_BACKSTOP_MS + 1);

const where = (): { readonly dir: string; readonly path: string } => {
  const dir = scratchDir();
  return { dir, path: join(dir, "journal.json") };
};

const once = (work: () => Promise<void>): (() => Promise<void>) => {
  let done = false;
  return async () => {
    if (done) return;
    done = true;
    await work();
  };
};

describe("a holder that lets go after its lock was broken", () => {
  test("a lock it moved by mistake is not put back once that owner has let go", async () => {
    const { dir, path } = where();
    const [bHolds, bMayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const [puttingBack, mayPutBack] = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    let taken = false;
    const files = {
      link: async (existing: string, created: string) => {
        if (taken) {
          puttingBack.resolve();
          await mayPutBack.promise;
        }
        taken = true;
        await link(existing, created);
      },
    };
    let b: Promise<void> | undefined;

    const a = withLock(
      path,
      frozenAt(START),
      processes,
      async () => {
        b = withLock(path, later, processes, async () => {
          bHolds.resolve();
          await bMayEnd.promise;
        });
        await bHolds.promise;
      },
      files,
    );
    await puttingBack.promise;
    bMayEnd.resolve();
    await b;
    mayPutBack.resolve();
    await a;

    expect(await readdir(dir)).toEqual([]);
  });

  test("a lock it moved by mistake is put back while that owner still holds it", async () => {
    const { path } = where();
    const [aMayEnd, aHolds] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const a = withLock(path, frozenAt(START), processes, async () => {
      aHolds.resolve();
      await aMayEnd.promise;
    });
    await aHolds.promise;

    const held = await withLock(path, later, processes, async (check) => {
      aMayEnd.resolve();
      await a;
      return check().then(
        () => "held",
        (error: unknown) => String(error),
      );
    });

    expect(held).toBe("held");
  });
});

describe("a holder that stalls before it writes", () => {
  test("held() refuses once another session broke the lock", async () => {
    const { path } = where();

    const refused = await withLock(path, frozenAt(START), processes, async (held) => {
      await fileJournal(path, later, { processes }).record("build", "B2", []);
      return held().then(
        () => "held",
        (error: unknown) => (hasCode(error, "journal") ? "journal" : String(error)),
      );
    });

    expect(refused).toBe("journal");
  });

  test("a record whose lock was broken meanwhile is retried, and both changes are kept", async () => {
    const { dir, path } = where();
    const stalled = fileJournal(path, frozenAt(START), {
      processes,
      beforeCommit: once(async () => {
        await fileJournal(path, later, { processes }).record("build", "B2", []);
      }),
    });

    await stalled.record("local", "A1", []);

    const reader = fileJournal(path, later);
    expect((await reader.stacks("build")).done.map((entry) => entry.label)).toEqual(["B2"]);
    expect((await reader.stacks("local")).done.map((entry) => entry.label)).toEqual(["A1"]);
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a write that bypassed the lock since the holder read is not overwritten", async () => {
    const { dir, path } = where();
    await fileJournal(path, frozenAt(START), { processes }).record("local", "A0", []);
    // Another writer that skips the lock: a whole new file renamed into place.
    const bypass = async (): Promise<void> => {
      const value = parseJson(await Bun.file(path).text());
      if (!isRaw(value)) throw new Error("the journal is not an object");
      const entry = { id: "b2", at: "x", label: "B2", ops: [] };
      const fresh = join(dir, "bypass.tmp");
      await Bun.write(fresh, JSON.stringify({ ...value, build: { done: [entry], undone: [] } }));
      await rename(fresh, path);
    };
    const stalled = fileJournal(path, frozenAt(START), { processes, beforeCommit: once(bypass) });

    await stalled.record("local", "A1", []);

    const reader = fileJournal(path, later);
    expect((await reader.stacks("build")).done.map((entry) => entry.label)).toEqual(["B2"]);
    expect((await reader.stacks("local")).done.map((entry) => entry.label)).toEqual(["A0", "A1"]);
  });

  test("the same bytes renamed into place still count as another write", async () => {
    const { dir, path } = where();
    await fileJournal(path, frozenAt(START), { processes }).record("local", "A0", []);
    let commits = 0;
    const replace = async (): Promise<void> => {
      commits += 1;
      if (commits > 1) return;
      const fresh = join(dir, "same.tmp");
      await Bun.write(fresh, await Bun.file(path).text());
      await rename(fresh, path);
    };

    await fileJournal(path, frozenAt(START), { processes, beforeCommit: replace }).record(
      "local",
      "A1",
      [],
    );

    expect(commits).toBe(2);
  });
});
