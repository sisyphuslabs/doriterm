import { expect, test } from "bun:test";
import { LAYOUT_DOC } from "@doriface/protocol/layout";
import { FakeCore, machine, space, terminal } from "./fake-core.test-support.ts";
import { onceRead, type RememberedRoster } from "./remembered-roster.ts";
import { Roster } from "./roster.ts";
import { until } from "./roster-wait.test-support.ts";

const LAYOUT = { spaces: [space("s1")] };
const REMEMBERED: RememberedRoster = {
  terminals: [terminal("old"), terminal("stays")],
  machines: [machine("gone")],
  order: { machine_order: ["gone-id", "core-1"] },
  docs: [[null, LAYOUT]],
  pins: [],
  ui: [],
};

function ended(core: FakeCore): Roster {
  const link = core.connection();
  link.drop();
  return new Roster(link, {
    remembered: REMEMBERED,
    every: () => () => undefined,
    whenVisible: () => () => undefined,
    schedule: (run) => (queueMicrotask(run), () => undefined),
  });
}

test("a roster an earlier page kept is shown before the core answers, and asks it nothing (#3232)", () => {
  const core = new FakeCore();
  const roster = ended(core);
  const stop = roster.subscribe(() => undefined);
  const { terminals, machines, order } = roster.snapshot;
  expect(terminals).toMatchObject({ loaded: true, remembered: true, terminals: REMEMBERED.terminals });
  expect(roster.live.get("old")?.address).toBe("old");
  expect(machines).toMatchObject({ listed: 0, remembered: true, views: REMEMBERED.machines });
  expect(order).toMatchObject({ phase: "ready", doc: REMEMBERED.order });
  expect(roster.docs.kept(null)).toEqual(LAYOUT);
  expect(core.calls).toEqual([]);
  stop();
});

test("the core's own answer replaces it, and until then its terminals are marked as remembered", async () => {
  const core = new FakeCore();
  core.terminals = [terminal("stays"), terminal("new")];
  const live = { spaces: [space("s1"), space("s2")] };
  core.setDoc(LAYOUT_DOC, live);
  const held = Promise.withResolvers<void>();
  core.holdSubscribe = held.promise;
  const roster = ended(core);
  const changes: string[] = [];
  roster.onChange((change) => changes.push(JSON.stringify(change)));
  const stop = roster.subscribe(() => undefined);
  roster.attach(core.connection());
  await Promise.resolve();
  await Promise.resolve();
  expect(roster.snapshot.terminals.remembered).toBe(true);
  held.resolve();
  await until(roster, () => roster.snapshot.machines.listed > 0, "the core's machines");
  expect(roster.snapshot.terminals.remembered).toBeUndefined();
  expect(roster.snapshot.terminals.terminals.map(({ address }) => address)).toEqual(["stays", "new"]);
  expect(roster.snapshot.machines).toMatchObject({ views: [], listed: 1 });
  expect(roster.snapshot.machines.remembered).toBeUndefined();
  await until(roster, () => roster.docs.stateOf(null)?.phase === "ready", "the core's layout");
  expect(roster.docs.kept(null)).toEqual(live);
  // A machine the earlier page listed is asked for no document, and its absence is no news.
  expect([...roster.docs.held.keys()]).toEqual([null]);
  expect(changes.filter((change) => change.includes("gone"))).toEqual([]);
  stop();
});

test("the kept machine order stays over a read that fails, until one is read", () => {
  const heard: string[] = [];
  const told = onceRead(REMEMBERED, (state) => heard.push(state.phase));
  told({ phase: "loading" });
  told({ phase: "unavailable", reason: "timeout" });
  expect(heard).toEqual([]);
  told({ phase: "ready", doc: null, version: 1 });
  told({ phase: "unavailable", reason: "timeout" });
  expect(heard).toEqual(["ready", "unavailable"]);
});
