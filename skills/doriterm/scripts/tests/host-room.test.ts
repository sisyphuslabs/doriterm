import { describe, expect, test } from "bun:test";
import { coreError } from "../src/errors.ts";
import { STATS_SCRIPT } from "../src/host-stats.ts";
import { toBase64, type Raw } from "../src/json.ts";
import { machinesApi } from "../src/machines.ts";
import { fakeCore, type FakeCore } from "./support/fake-core.ts";

const statsOf = ({
  loadPerCore = 0.25,
  memoryFreePct = 60,
  diskFreeGb = 100,
}: { loadPerCore?: number; memoryFreePct?: number; diskFreeGb?: number } = {}): Raw => {
  const stdout = [
    "os=Linux",
    "cores=4",
    `load1=${loadPerCore * 4}`,
    "memTotalKb=1000000",
    `memAvailKb=${Math.round(10000 * memoryFreePct)}`,
    "diskTotalKb=1000000000",
    `diskAvailKb=${Math.round(diskFreeGb * 1048576)}`,
    "",
  ].join("\n");
  return { code: 0, stdout: toBase64(stdout), stderr: "", ms: 1 };
};

const raw = (text: string): Raw => ({ code: 0, stdout: toBase64(text + "\n"), stderr: "", ms: 1 });

const missingLoad = (): Raw => raw("os=Linux\ncores=4");

const emptyLoad = (): Raw =>
  raw(
    "os=Linux\ncores=4\nload1=\nmemTotalKb=1000000\nmemAvailKb=600000\ndiskTotalKb=1000000000\ndiskAvailKb=104857600",
  );

const noMemory = (load1: number): Raw =>
  raw(
    `os=Linux\ncores=4\nload1=${load1}\nmemTotalKb=0\nmemAvailKb=0\ndiskTotalKb=1000000000\ndiskAvailKb=100000000`,
  );

const fleet = (
  rows: readonly { readonly name: string; readonly state?: string }[],
  replies: Readonly<Record<string, Raw | "drop">>,
): FakeCore =>
  fakeCore({
    machines: rows.map((row) => ({ name: row.name, state: row.state ?? "connected" })),
    exec: (machine) => {
      const name = machine ?? "local";
      const reply = replies[name];
      if (reply === undefined) throw coreError("unavailable", `no answer from ${name}`);
      if (reply === "drop") throw coreError("unavailable", `the link to ${name} dropped`);
      return reply;
    },
  });

const propose = (core: FakeCore, on?: string) =>
  machinesApi(core.rpc).propose(on === undefined ? undefined : { on });

describe("machines.propose", () => {
  test("a full machine names one connected other with room, the most free memory first, with its numbers", async () => {
    const core = fleet([{ name: "alpha" }, { name: "beta" }, { name: "gamma" }], {
      local: statsOf({ loadPerCore: 1.5 }),
      alpha: statsOf({ memoryFreePct: 55 }),
      beta: statsOf({ loadPerCore: 0.3, memoryFreePct: 70, diskFreeGb: 120 }),
      gamma: statsOf({ loadPerCore: 1 }),
    });

    expect(await propose(core)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["load 1.5 per core >= 1"],
      proposal: { machine: "beta", loadPerCore: 0.3, memoryFreePct: 70, diskFreeGb: 120 },
    });
  });

  test("a machine with room starts no question even when others have room", async () => {
    const core = fleet([{ name: "alpha" }], {
      local: statsOf(),
      alpha: statsOf(),
    });

    expect(await propose(core)).toEqual({ on: "local", verdict: "room", reasons: [] });
    expect(core.calls().filter((call) => call.method === "machine.exec")).toHaveLength(1);
  });

  test("a candidate with an unread value is not room", async () => {
    const core = fleet([{ name: "partial" }], {
      local: statsOf({ loadPerCore: 1 }),
      partial: noMemory(1),
    });
    const result = await propose(core);

    expect(result.verdict).toBe("full");
    expect(result.proposal).toBeUndefined();
  });

  test("a full machine with no other room proposes none", async () => {
    const core = fleet([{ name: "alpha" }, { name: "beta" }], {
      local: statsOf({ memoryFreePct: 10 }),
      alpha: statsOf({ loadPerCore: 1 }),
      beta: statsOf({ diskFreeGb: 10 }),
    });
    const result = await propose(core);

    expect(result).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["memory 10% free < 20%"],
    });
    expect("proposal" in result).toBe(false);
  });

  test("room starts at load below 1 per core, memory at 20% free and disk at 50 GB free", async () => {
    const room = fleet([{ name: "alpha" }], {
      local: statsOf({ loadPerCore: 0.99, memoryFreePct: 20, diskFreeGb: 50 }),
      alpha: statsOf(),
    });
    const full = fleet([{ name: "alpha" }], {
      local: statsOf({ loadPerCore: 1, memoryFreePct: 19.9, diskFreeGb: 49 }),
      alpha: statsOf(),
    });

    expect((await propose(room)).verdict).toBe("room");
    expect(await propose(full)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["load 1.0 per core >= 1", "memory 19.9% free < 20%", "disk 49 GB free < 50 GB"],
      proposal: { machine: "alpha", loadPerCore: 0.25, memoryFreePct: 60, diskFreeGb: 100 },
    });
  });

  test("a value just below a limit is shown below it", async () => {
    const core = fleet([{ name: "alpha" }], {
      local: statsOf({ memoryFreePct: 19.99, diskFreeGb: 49.95 }),
      alpha: statsOf(),
    });

    expect((await propose(core)).reasons).toEqual([
      "memory 19.9% free < 20%",
      "disk 49.9 GB free < 50 GB",
    ]);
  });

  test("a full target whose other machines could not be read proposes none", async () => {
    const core = fleet([{ name: "broken" }, { name: "unreachable", state: "unreachable" }], {
      local: statsOf({ loadPerCore: 1.2 }),
      broken: missingLoad(),
    });

    expect(await propose(core)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["load 1.2 per core >= 1"],
    });
  });

  test("an other machine whose link dropped is never counted as room", async () => {
    const core = fleet([{ name: "dropped" }], {
      local: statsOf({ memoryFreePct: 10 }),
      dropped: "drop",
    });

    expect(await propose(core)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["memory 10% free < 20%"],
    });
  });

  test("a target whose stats could not be read is unknown and proposes nothing", async () => {
    const core = fleet([{ name: "alpha" }], {
      local: missingLoad(),
      alpha: statsOf(),
    });
    const result = await propose(core);

    expect(result.verdict).toBe("unknown");
    expect(result.proposal).toBeUndefined();
    expect(result.reasons[0]).toContain("load1");
  });

  test("a target that is not connected is unknown, proposes nothing, and reads no machine", async () => {
    const core = fleet([{ name: "alpha", state: "unreachable" }], {
      local: statsOf(),
      alpha: statsOf(),
    });

    expect(await propose(core, "alpha")).toEqual({
      on: "alpha",
      verdict: "unknown",
      reasons: ["not connected (unreachable)"],
    });
    expect(core.calls().map((call) => call.method)).not.toContain("machine.exec");
  });

  test("an empty load line is unread: the target is unknown and a candidate is never room", async () => {
    const asTarget = fleet([{ name: "alpha" }], { local: emptyLoad(), alpha: statsOf() });
    const target = await propose(asTarget);
    expect(target.verdict).toBe("unknown");
    expect(target.proposal).toBeUndefined();
    expect(target.reasons[0]).toContain("load1");

    const asCandidate = fleet([{ name: "blank" }], {
      local: statsOf({ memoryFreePct: 10 }),
      blank: emptyLoad(),
    });
    expect(await propose(asCandidate)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["memory 10% free < 20%"],
    });
  });

  test("a target whose memory total is unread is unknown unless a read value shows it full", async () => {
    const unknown = fleet([{ name: "alpha" }], { local: noMemory(1), alpha: statsOf() });
    expect(await propose(unknown)).toEqual({
      on: "local",
      verdict: "unknown",
      reasons: ["memory could not be read"],
    });

    const full = fleet([{ name: "alpha" }], { local: noMemory(4), alpha: statsOf() });
    expect(await propose(full)).toEqual({
      on: "local",
      verdict: "full",
      reasons: ["load 1.0 per core >= 1"],
      proposal: { machine: "alpha", loadPerCore: 0.25, memoryFreePct: 60, diskFreeGb: 100 },
    });
  });

  test("equal free memory keeps the first machine listed", async () => {
    const core = fleet([{ name: "alpha" }, { name: "beta" }], {
      local: statsOf({ loadPerCore: 1 }),
      alpha: statsOf({ memoryFreePct: 60 }),
      beta: statsOf({ memoryFreePct: 60 }),
    });

    expect((await propose(core)).proposal?.machine).toBe("alpha");
  });

  test("only reads: every exec is the stats script and no terminal or write is called", async () => {
    const core = fleet([{ name: "alpha" }, { name: "beta" }], {
      local: statsOf({ loadPerCore: 1 }),
      alpha: statsOf(),
      beta: statsOf(),
    });
    await propose(core);

    const calls = core.calls();
    expect(calls.map((call) => call.method)).toEqual([
      "server.status",
      "machine.list",
      "machine.exec",
      "server.status",
      "machine.list",
      "machine.exec",
      "machine.exec",
    ]);
    expect(
      calls.filter((call) => call.method === "machine.exec").map((call) => call.params["line"]),
    ).toEqual([STATS_SCRIPT, STATS_SCRIPT, STATS_SCRIPT]);
    expect(core.addresses()).toEqual([]);
  });

  test("a remote target can be the full machine, leaving local and the rest as candidates", async () => {
    const core = fleet([{ name: "build" }, { name: "alpha" }], {
      local: statsOf({ memoryFreePct: 80 }),
      build: statsOf({ memoryFreePct: 10 }),
      alpha: statsOf({ memoryFreePct: 40 }),
    });

    expect(await propose(core, "build")).toEqual({
      on: "build",
      verdict: "full",
      reasons: ["memory 10% free < 20%"],
      proposal: { machine: "local", loadPerCore: 0.25, memoryFreePct: 80, diskFreeGb: 100 },
    });
  });

  test("an unknown machine is not_found and an empty name is refused", async () => {
    const core = fleet([{ name: "build" }], { local: statsOf(), build: statsOf() });

    await expect(propose(core, "ghost")).rejects.toMatchObject({ code: "machine_unknown" });
    await expect(propose(core, "")).rejects.toMatchObject({ code: "bad_options" });
  });
});
