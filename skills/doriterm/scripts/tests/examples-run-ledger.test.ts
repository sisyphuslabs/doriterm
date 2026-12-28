import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runLedger, type Launch } from "../examples/run-ledger.ts";
import { connect } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { fakeCore } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const setUp = () => {
  const dir = scratchDir();
  const work = join(dir, "work-a");
  mkdirSync(work);
  const core = fakeCore({
    terminals: [
      { address: "build/t7", name: "lane-a", pid: 4100 },
      { address: "build/t8", name: "lane-b", pid: 999 },
      { address: "build/t9", name: "export-a" },
      { address: "t3", name: "export-a" },
    ],
  });
  let clock = 1_000;
  const ledger = runLedger(join(dir, "ledger.jsonl"), () => (clock += 1));
  const launch = (more: Partial<Launch>): Launch => ({
    address: "build/t7",
    name: "lane-a",
    pid: 4100,
    task: "T-1",
    attempt: 1,
    writes: ["branch fix/t-1"],
    result: join(dir, "T-1.1.json"),
    dirs: [],
    jobs: [],
    ...more,
  });
  return { dir, work, core, dt: connect({ rpc: core.rpc }), ledger, launch };
};

describe("a run ledger kept in the run folder", () => {
  test("reconcile tells a live entry, a replaced occupant and a terminal that is gone apart", async () => {
    const { dt, ledger, launch } = setUp();
    ledger.record(launch({}));
    ledger.record(launch({ address: "build/t8", name: "lane-b", pid: 4200 }));
    ledger.record(launch({ address: "build/t5", name: "lane-c" }));

    const states = (await ledger.reconcile(dt)).map((row) => [row.launch.address, row.state]);

    expect(states).toEqual([
      ["build/t7", "live"],
      ["build/t8", "replaced"],
      ["build/t5", "gone"],
    ]);
  });

  test("close ends its terminal, its jobs and its folders, and appends the read-back receipt", async () => {
    const { dir, work, core, dt, ledger, launch } = setUp();
    ledger.record(launch({ dirs: [work], jobs: ["build/t9", "build/t4"] }));

    const receipt = await ledger.close(dt, "build/t7");

    expect(receipt).toEqual({
      terminal: "closed",
      dirs: { [work]: "gone" },
      jobs: { "build/t9": "closed", "build/t4": "gone" },
    });
    expect(core.addresses()).toEqual(["build/t8", "t3"]);
    expect(existsSync(work)).toBe(false);
    expect(ledger.open()).toEqual([]);
    const rows = readFileSync(join(dir, "ledger.jsonl"), "utf8").trim().split("\n");
    expect(rows.map((row) => JSON.parse(row))).toMatchObject([
      { kind: "open", at: 1_001 },
      { kind: "closed", at: 1_002, address: "build/t7", receipt },
    ]);
  });

  test("a launch recorded again at an address that was closed is open", async () => {
    const { dt, ledger, launch } = setUp();
    ledger.record(launch({}));
    await ledger.close(dt, "build/t7");

    ledger.record(launch({ pid: 4300, attempt: 2 }));

    expect(ledger.open().map((each) => each.attempt)).toEqual([2]);
  });

  test("a terminal that holds another occupant is left in place and the receipt says so", async () => {
    const { core, dt, ledger, launch } = setUp();
    ledger.record(launch({ address: "build/t8", name: "lane-b", pid: 4200 }));

    const receipt = await ledger.close(dt, "build/t8");

    expect(receipt.terminal).toBe("kept: another occupant");
    expect(core.addresses()).toContain("build/t8");
  });

  test.each(["a-name-longer-than-thirty-two-chars", "Upper", "t7"])(
    "the name %p hc would refuse is refused before anything is recorded",
    (name) => {
      const { ledger, launch } = setUp();

      expect(() => ledger.record(launch({ name }))).toThrow(DoritermError);
      expect(ledger.open()).toEqual([]);
    },
  );
});
