import { describe, expect, test } from "bun:test";
import type { FleetEvent } from "../src/bunshin/fleet-events.ts";
import { A, B, collect, fleetRig } from "./support/fleet-rig.ts";

const jobs = { topics: ["job"], machineIds: [A] } as const;
const payloads = (events: readonly FleetEvent[]) => events.map((event) => event.payload);

describe("one feed per machine, whatever the number of sources", () => {
  test("sources of one client share one poll, and each gets every event once", async () => {
    const rig = fleetRig();
    const all = [1, 2, 3].map(() => collect(rig.feed.events(jobs), 2));
    await rig.hand.armed(3);
    await rig.polled(A, 1);
    expect(rig.polls(A)).toBe(1);
    rig.log(A).publish("job", "x");
    rig.log(A).publish("job", "y");
    const seen = await Promise.all(all.map((each) => each.full));

    expect(seen.map(payloads)).toEqual([
      ["x", "y"],
      ["x", "y"],
      ["x", "y"],
    ]);
    rig.feed.close();
  });

  test("a source that comes back gets what it missed, and its sibling gets nothing twice", async () => {
    const rig = fleetRig();
    const source = rig.feed.events(jobs);
    const away = collect(source, 1);
    const stayed = collect(rig.feed.events(jobs), 2);
    await rig.hand.armed(2);
    await rig.polled(A, 1);
    away.stop();
    rig.log(A).publish("job", "missed");
    await rig.polled(A, 2);
    const back = collect(source, 2);
    rig.log(A).publish("job", "later");
    const [returned, sibling] = await Promise.all([back.full, stayed.full]);

    expect(payloads(returned)).toEqual(["missed", "later"]);
    expect(payloads(sibling)).toEqual(["missed", "later"]);
    rig.feed.close();
  });

  test("two machines that swap names are each read under their new one", async () => {
    const rig = fleetRig();
    const both = collect(rig.feed.events({ topics: ["job"], machineIds: [A, B] }), 2);
    await rig.hand.armed(1);
    await Promise.all([rig.polled(A, 1), rig.polled(B, 1)]);
    rig.renamed.set(A, "b").set(B, "a");
    rig.hand.fire();
    await rig.hand.armed(1);

    expect(rig.dialed).toEqual([
      ["a", A],
      ["b", B],
      ["b", A],
      ["a", B],
    ]);
    both.stop();
    rig.feed.close();
  });

  test("a gap marks only the source it cut off", async () => {
    const rig = fleetRig();
    const source = rig.feed.events(jobs);
    const away = collect(source, 1);
    const stayed = collect(rig.feed.events(jobs), 3);
    await rig.hand.armed(2);
    await rig.polled(A, 1);
    away.stop();
    rig.log(A).publish("job", 1);
    rig.log(A).publish("job", 2);
    await rig.polled(A, 2);
    rig.log(A).forget(1);
    const back = collect(source, 2);
    await rig.hand.armed(2);
    rig.log(A).publish("job", 3);
    const [returned, sibling] = await Promise.all([back.full, stayed.full]);

    expect(returned.map((event) => [event.payload, event.gap === true])).toEqual([
      [2, true],
      [3, false],
    ]);
    expect(sibling.map((event) => [event.payload, event.gap === true])).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
    rig.feed.close();
  });

  test("a log that began again is read from its start, marked gap", async () => {
    const rig = fleetRig();
    rig.log(A).publish("job", "old");
    rig.log(A).publish("job", "older");
    const got = collect(rig.feed.events(jobs), 1);
    await rig.polled(A, 1);
    rig.log(A).restart();
    rig.log(A).publish("job", "new");

    expect((await got.full).map((event) => [event.payload, event.gap])).toEqual([["new", true]]);
    rig.feed.close();
  });

  test("the poll ends with the last source, not before", async () => {
    const rig = fleetRig();
    const first = rig.feed.events(jobs);
    const second = rig.feed.events(jobs);
    first.subscribe(() => undefined);
    second.subscribe(() => undefined);
    await rig.hand.armed(2);
    await rig.polled(A, 1);
    const [poll] = rig.signals(A).slice(-1);
    await first[Symbol.asyncDispose]();
    const withOneLeft = poll?.aborted;
    await second[Symbol.asyncDispose]();

    expect([withOneLeft, poll?.aborted]).toEqual([false, true]);
  });
});
