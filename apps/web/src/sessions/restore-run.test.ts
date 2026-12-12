import { expect, test } from "bun:test";
import type { JsonObject, TerminalRunParams } from "@doriface/protocol";
import { panesOf, tabsOf, terminalBlock } from "@doriface/protocol/layout";
import { terminal } from "../roster/fake-core.test-support.ts";
import type { Restorable } from "./restorable.ts";
import { restoreAll, type RestoreDeps } from "./restore-run.ts";

const row = (address: string, command: readonly string[], rerun: boolean): Restorable => ({
  address,
  name: command[0] ?? "",
  machine: "build-box",
  folder: "~/api",
  command,
  endedMs: 0,
  rerun,
});

function fakes(start: number) {
  let doc: JsonObject = {
    spaces: [
      {
        id: "spc1",
        name: "api",
        tabs: [
          {
            id: "tb1",
            name: "api",
            root: { id: "r1", type: "row", children: [terminalBlock("p1", "t4"), terminalBlock("p2", "t5")] },
          },
        ],
      },
    ],
  };
  const runs: TerminalRunParams[] = [];
  const typed: [string, string][] = [];
  let next = start;
  const deps: RestoreDeps = {
    run: (params) => {
      runs.push(params);
      return Promise.resolve(terminal(`build-box/t${next++}`));
    },
    editLayout: (_machine, edit) => {
      doc = edit(doc) ?? doc;
      return Promise.resolve();
    },
    typeWhenShown: (address, text) => void typed.push([address, text]),
  };
  return { deps, runs, typed, layout: () => panesOf(tabsOf(doc)[0]?.root ?? {}).map(({ id, terminal: t }) => [id, t]) };
}

test("each stopped terminal comes back in its own pane; only a non-shell command is typed, never run", async () => {
  const { deps, runs, typed, layout } = fakes(9);
  const done = await restoreAll(
    [row("build-box/t4", ["omo"], true), row("build-box/t5", ["bun", "run", "deploy"], false)],
    deps,
  );
  expect(done.map(({ stopped, address, placed }) => [stopped, address, placed])).toEqual([
    ["build-box/t4", "build-box/t9", true],
    ["build-box/t5", "build-box/t10", true],
  ]);
  expect(runs).toEqual([
    { cwd: "~/api", on: "build-box", argv: ["omo"] },
    { cwd: "~/api", on: "build-box" },
  ]);
  expect(typed).toEqual([["build-box/t10", "bun run deploy"]]);
  expect(layout()).toEqual([
    ["p1", "t9"],
    ["p2", "t10"],
  ]);
});

test("a stopped terminal no pane showed still restores, and says it was not placed", async () => {
  const { deps } = fakes(9);
  const [done] = await restoreAll([row("build-box/t7", ["zsh"], true)], deps);
  expect(done?.placed).toBe(false);
  expect(done?.address).toBe("build-box/t9");
});
