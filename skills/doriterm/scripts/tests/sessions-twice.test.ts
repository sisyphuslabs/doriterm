import { expect, test } from "bun:test";
import { coreError } from "../src/errors.ts";
import type { Rpc } from "../src/rpc.ts";
import { startOnce } from "../src/session-claim.ts";
import { sessionsApi } from "../src/sessions.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { stoppedRows } from "./support/stopped-rows.ts";

/** t4 went with its core. `starts` is what each start of its program does, in order. */
const stopped = (...starts: readonly (() => void)[]) => stoppedAs(null, starts);
const stoppedAs = (name: string | null, starts: readonly (() => void)[]) => {
  const ended = new Set<unknown>();
  const left = [...starts];
  const runs: string[] = [];
  const row = (address: string, state: string, reason: string | null) =>
    terminalRow(address, { name, argv: ["bash"], cwd: "/", state, reason });
  const core = fakeCore({
    spaces: [space("sp", "Home", [tab("tb", "api", "t4")])],
    answers: {
      ...stoppedRows(() => [
        ...(ended.has("t4") ? [] : [row("t4", "finished", "server_stop")]),
        ...runs.map((address) =>
          ended.has(address) ? row(address, "finished", "exited") : row(address, "live", null),
        ),
      ]),
      "terminal.run": () => {
        left.shift()?.();
        runs.push(`t${runs.length + 10}`);
        return row(runs.at(-1) ?? "", "live", null);
      },
      "terminal.rm": ({ terminal }) => {
        if (ended.has(terminal)) throw coreError("not_found", `no terminal ${String(terminal)}`);
        ended.add(terminal);
        return {};
      },
    },
  });
  // Each caller is a client of its own.
  const restore = () => sessionsApi(depsFor(core), "t9").restore(["t4"]);
  return { runs, ended, restore, sessions: sessionsApi(depsFor(core), "t9") };
};

const REFUSED = { stopped: "t4", address: null, error: { code: "already_restored" } };

test("a session named twice in one restore starts once", async () => {
  const { runs, sessions } = stopped();

  const rows = await sessions.restore(["t4", "t4"]);

  expect(rows.map((row) => row.stopped)).toEqual(["t4"]);
  expect(runs).toHaveLength(1);
});

test("callers that restore one session at once start it once; the others are told", async () => {
  const { runs, restore } = stopped();

  const rows = (await Promise.all([restore(), restore(), restore()])).flat();

  expect(runs).toEqual(["t10"]);
  expect(rows.map((row) => row.address)).toEqual(["t10", null, null]);
  expect(rows.slice(1)).toMatchObject([REFUSED, REFUSED]);
});

test("a restored session is not started again while it runs, and is once it ended", async () => {
  const { runs, ended, restore, sessions } = stopped();
  await restore();

  const [again] = await restore();
  const [planned] = await sessions.restore(["t4"], { dryRun: true });
  ended.add("t10");
  const [later] = await restore();

  expect([again, planned]).toMatchObject([REFUSED, REFUSED]);
  expect(String(again?.error)).toContain("already runs again as t10");
  expect([later?.address, runs]).toEqual(["t11", ["t10", "t11"]]);
});

test("a start that was refused may be tried again; one whose reply was lost may not", async () => {
  const refused = stopped(() => {
    throw coreError("spawn_failed", "no such folder");
  });
  const lost = stopped(() => {
    throw coreError("hc_timeout", "no answer in 30 s");
  });

  await refused.restore();
  await lost.restore();

  expect(await refused.restore()).toMatchObject([{ address: "t10" }]);
  expect(await lost.restore()).toMatchObject([REFUSED]);
  expect(lost.runs).toEqual([]);
});

test("a start nobody heard of is made again on request, the person's own with their words", async () => {
  const lost = () => {
    throw coreError("hc_timeout", "no answer in 30 s");
  };
  const { runs, restore, sessions } = stoppedAs("opened-abc", [lost]);
  const asked = "bring my shell back";
  await sessions.restore(["t4"], { asked });

  const [refused] = await sessions.restore(["t4"], { asked });
  const again = await sessions.restore(["t4"], { asked, again: true });

  expect(refused).toMatchObject(REFUSED);
  expect(refused?.error).toMatchObject({ hint: expect.stringContaining("again: true") });
  expect(again).toMatchObject([{ address: "t10" }]);
  expect(await sessions.restore(["t4"], { asked, again: true })).toMatchObject([REFUSED]);
  expect((await restore())[0]?.error).toMatchObject({ code: "protected" });
  expect(runs).toEqual(["t10"]);
});

const labelled = (labels: Readonly<Record<string, string>>) => {
  const core = fakeCore({
    terminals: [
      { address: "t4", state: "finished", labels },
      { address: "t10", state: "live" },
    ],
  });
  return { core, listed: { address: "t4", labels: { ...labels } } };
};
const AGAIN = { dryRun: false, again: true };

test("a claim that names its terminal by the time the new one lands is not given up", async () => {
  const { core, listed } = labelled({ "dori.restore/x": "starting" });
  // The other caller's start came through after this one read the list.
  await core.rpc("terminal.label", { terminal: "t4", labels: { "dori.restore/x": "t10" } });

  const work = startOnce(core.rpc, listed, AGAIN, () => Promise.reject(new Error("started")));

  await expect(work).rejects.toMatchObject({ code: "already_restored" });
  expect(core.labelsOf("t4")).toEqual({ "dori.restore/x": "t10" });
});

test("a caller given up that comes through during the new start keeps its claim", async () => {
  const { core, listed } = labelled({ "dori.restore/x": "starting" });

  await startOnce(core.rpc, listed, AGAIN, async () => {
    await core.rpc("terminal.label", { terminal: "t4", labels: { "dori.restore/x": "t10" } });
    return "t11";
  });

  expect(Object.values(core.labelsOf("t4")).toSorted()).toEqual(["t10", "t11"]);
});

test("the claim names the new terminal though its first write failed, and old claims go", async () => {
  const { core, listed } = labelled({ "dori.restore/x": "starting" });
  let writes = 0;
  const rpc: Rpc = async (method, params) => {
    if (method === "terminal.label" && ++writes === 3) throw coreError("unavailable", "gone");
    return core.rpc(method, params);
  };

  expect(await startOnce(rpc, listed, AGAIN, async () => "t10")).toBe("t10");

  expect(Object.values(core.labelsOf("t4"))).toEqual(["t10"]);
});

test("a session named twice, or dismissed by two callers at once, is dismissed for each", async () => {
  const dismissed = { dismissed: ["t4"] };
  const { sessions } = stopped();

  expect(await stopped().sessions.dismiss(["t4", "t4"])).toEqual(dismissed);
  expect(await Promise.all([sessions.dismiss(["t4"]), sessions.dismiss(["t4"])])).toEqual([
    dismissed,
    dismissed,
  ]);
});
