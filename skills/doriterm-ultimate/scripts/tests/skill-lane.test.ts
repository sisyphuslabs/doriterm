import { describe, expect, test } from "bun:test";
import { connect, laneLabels, spaceForProject } from "../sdk.ts";
import type { Raw } from "../src/json.ts";
import { fakeCore, shape } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { scratchDir } from "./support/scratch.ts";

// The lane recipe in SKILL.md, run as written against a machine that is not this one.
describe("the lane recipe in SKILL.md", () => {
  test("starts the lane on the named machine and shows it in that machine's window", async () => {
    const runs: Raw[] = [];
    const core = fakeCore({
      remoteSpaces: { box: [] },
      machines: [{ name: "box", state: "connected" }],
      terminals: [{ address: "box/t7", name: "omo" }],
      answers: {
        "terminal.run": (params) => {
          runs.push(params);
          return terminalRow("box/t7", { labels: params["labels"] ?? {} });
        },
      },
    });
    const dt = connect({ rpc: core.rpc, skillStateDir: scratchDir() });

    const machine = "box";
    const space = spaceForProject("doriterm");
    await dt.workspace.ensureSpace(space, { machine });
    const box = await dt.machines.get(machine);
    const lane = await box.spawn("omo", { labels: laneLabels("doriterm", "my-lane") });
    await dt.workspace.show(lane.address, space, { machine });

    expect(runs.map((params) => params["on"])).toEqual(["box"]);
    expect(shape(core.value("box"))).toEqual({ "doriterm-dori": ["omo"] });
    expect(shape(core.value())).toEqual({});
  });
});
