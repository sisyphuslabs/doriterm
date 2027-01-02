import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { HelloResult } from "@doriface/protocol";
import { machine, terminal } from "../roster/fake-core.test-support.ts";
import { rosterFor } from "../roster/rosters.ts";
import { memoryStore } from "../storage/idb.ts";
import { ScreenCache } from "../storage/screen-cache.ts";
import { memoryRecords } from "../storage/screen-records.test-support.ts";
import { rememberedScreen } from "./remembered-screens.ts";
import { hasEnded, hasTab, keepWorkspace, recallWorkspace, type RememberedWorkspace } from "./workspace.ts";

const hello = (id: string): HelloResult =>
  ({
    core: { id, name: "studio" },
    features: [],
    framed: true,
    generation: 1,
    methods: [],
    version: "0.1.21",
  }) as never;
const SCREEN = { cols: 80, rows: 24, tail: [], screen: "$ ls", cursor: { row: 0, col: 4, visible: true } };
const workspace = (id: string): RememberedWorkspace => ({
  hello: hello(id),
  roster: {
    terminals: [terminal("t1"), terminal("t2", { state: "finished" }), terminal("away/t9", { state: "finished" })],
    machines: [machine("bee"), machine("away", "offline")],
    docs: [[null, { spaces: [] }]],
    pins: [],
    ui: [],
  },
});
const tab = (id: string) => ({ id, name: "", root: { id, type: "row", children: [] } });
const doc = (id: string) => ({ spaces: [{ id: "spc", name: "", tabs: [tab(id)] }] });
const newCache = (): ScreenCache => new ScreenCache({ storage: memoryStore(), records: memoryRecords().records });

test("a kept workspace comes back on an ended connection, with its screens", async () => {
  const cache = newCache();
  await cache.writeScreen("core-a", "t1", SCREEN);
  await cache.writeScreen("core-a", "t2", SCREEN);
  await keepWorkspace(cache, "host", workspace("core-a"));
  const shown: HcConnection[] = [];
  await recallWorkspace(
    cache,
    "host",
    () => true,
    (connection) => shown.push(connection),
  );
  const [connection] = shown;
  if (connection === undefined) throw new Error("nothing was shown");
  expect(connection.closed).toBe(true);
  await expect(connection.call("terminal.list")).rejects.toThrow("closed");
  expect(rememberedScreen(connection, "t1")).toEqual(SCREEN);
  // t2 had ended when the workspace was kept.
  expect(rememberedScreen(connection, "t2")).toBeUndefined();
  expect(rosterFor(connection).snapshot.terminals.remembered).toBe(true);
});

test("nothing is shown for another machine, or once the live connection has opened", async () => {
  const cache = newCache();
  await keepWorkspace(cache, "host", workspace("core-b"));
  const shown: HcConnection[] = [];
  await recallWorkspace(
    cache,
    "other",
    () => true,
    (connection) => shown.push(connection),
  );
  await recallWorkspace(
    cache,
    "host",
    () => false,
    (connection) => shown.push(connection),
  );
  expect(shown).toEqual([]);
});

test("nothing is shown when the tab last shown was opened too late to be kept", async () => {
  const cache = newCache();
  await keepWorkspace(cache, "host", workspace("core-d"));
  const shown: HcConnection[] = [];
  const recall = (key: string | null): Promise<void> =>
    recallWorkspace(
      cache,
      "host",
      () => true,
      (connection) => shown.push(connection),
      () => key,
    );
  await recall("tb-new");
  expect(shown).toEqual([]);
  await recall(null);
  expect(shown).toHaveLength(1);
});

test("a tab is known by its document, on whichever machine, and a loose one is not: no reload draws it", () => {
  const { roster } = workspace("core-e");
  const kept = { ...roster, docs: [[null, doc("tb-1")] as const, ["bee-id", doc("tb-2")] as const] };
  const known = ["tb-1", "bee-id/tb-2", "transient", "tb-2", "loose:local:t1", "loose:local:t2"];
  expect(known.map((key) => hasTab(kept, key))).toEqual([true, true, true, false, false, false]);
});

test("a terminal of a machine that is away is not taken for ended", () => {
  const { roster } = workspace("core-c");
  expect(hasEnded(roster, "t1")).toBe(false);
  expect(hasEnded(roster, "t2")).toBe(true);
  expect(hasEnded(roster, "gone")).toBe(true);
  // It is finished in what was kept, but its machine cannot be asked.
  expect(hasEnded(roster, "away/t9")).toBe(false);
  expect(hasEnded(roster, "bee/t9")).toBe(true);
});
