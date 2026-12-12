import { expect, test } from "bun:test";
import { FakeCore, machine } from "./fake-core.test-support.ts";
import { MACHINE_REFRESH_MS, Roster } from "./roster.ts";
import { shownSnapshot } from "./use-roster.ts";

/** A roster on `core` whose 10 s read runs when `tick()` says; `until(ok)` settles at the first notification after which ok holds. */
function rosterOn(core: FakeCore) {
  const timers: (() => void)[] = [];
  const roster = new Roster(core.connection(), {
    every: (run, ms) => {
      if (ms === MACHINE_REFRESH_MS) timers.push(run);
      return () => undefined;
    },
    whenVisible: () => () => undefined,
    schedule: (run) => (queueMicrotask(run), () => undefined),
    now: () => 1_000,
  });
  // One listener for the whole test, as a mounted page holds: the roster stops when its last listener goes.
  roster.subscribe(() => undefined);
  const until = (ok: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      const stop = roster.subscribe(() => {
        if (!ok()) return;
        stop();
        resolve();
      });
    });
  const listed = (): number => roster.snapshot.machines.listed;
  const first = until(() => listed() > 0);
  return { roster, first, until, listed, tick: () => timers.forEach((run) => run()) };
}

test("a 10 s read that finds the same machines keeps the drawn snapshot, while the roster still counts it (R3 C4)", async () => {
  const core = new FakeCore();
  core.machines = [machine("rack")];
  const { roster, first, until, listed, tick } = rosterOn(core);
  await first;
  // The first read opens the machine's documents; a document landing is a change, so the comparison starts once they have.
  const landed = (): boolean =>
    [roster.docs, roster.pins, roster.ui].every((docs) =>
      [null, "rack-id"].every((id) => docs.stateOf(id)?.phase === "ready"),
    );
  if (!landed()) await until(landed);
  const drawn = shownSnapshot(roster);
  const reads = listed();

  const read = until(() => listed() === reads + 1);
  tick();
  await read;
  expect(shownSnapshot(roster)).toBe(drawn);

  core.machines = [machine("rack"), machine("bee")];
  const changed = until(() => listed() === reads + 2);
  tick();
  await changed;
  expect(shownSnapshot(roster)).not.toBe(drawn);
  expect(shownSnapshot(roster).machines.views.map((view) => view.name)).toEqual(["bee", "rack"]);
});

test("the first read is drawn even when it lists no machine, since a read being in is what Spaces waits for", async () => {
  const core = new FakeCore();
  const { roster, first } = rosterOn(core);
  const before = shownSnapshot(roster);
  expect(before.machines.listed).toBe(0);
  await first;
  await roster.linesIdle();
  const after = shownSnapshot(roster);
  expect(after.machines.listed).toBeGreaterThan(0);
  expect(after).toBe(roster.snapshot);
});
