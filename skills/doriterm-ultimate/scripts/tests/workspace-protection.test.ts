import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isKind } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const window = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [
        tab("tb-ok", "ok", "t1"),
        tab("tb-q", "q", "t5"),
        tab("tb-gone", "gone", "t6"),
      ]),
      space("sp-d", "d-dori"),
    ],
    terminals: [
      { address: "t1", name: "worker" },
      { address: "t5", name: "opened-aa" },
      { address: "t7", name: "opened-77" },
      { address: "t8", name: "helper-8" },
    ],
  });

describe("showing the person's terminal", () => {
  test.each(["t5", "t7"])("show %s is refused and nothing is written", async (terminal) => {
    const core = window();
    const before = core.value();

    const kind = await workspaceApi(depsFor(core), NO_CONFIG)
      .show(terminal, "d-dori")
      .then(
        () => "resolved",
        (error: unknown) => (isKind(error, "protected") ? "protected" : String(error)),
      );

    expect(kind).toBe("protected");
    expect(core.value()).toEqual(before);
  });
});

describe("an undo or redo that changes nothing", () => {
  test("passes its entry over, so the next undo reverts the older change", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t1"], "d-dori");
    await workspace.show("t8", "d-dori");
    await core.rpc("terminal.rm", { terminal: "t8" });

    const skipped = await workspace.undo();
    await workspace.undo();

    expect(skipped).toMatchObject({
      written: false,
      notes: [expect.stringContaining("t8"), expect.stringContaining("passed over")],
    });
    expect(shape(core.value())).toEqual({ Home: ["ok", "q", "gone"], "d-dori": ["helper-8"] });
    const history = await workspace.history();
    expect(history.done).toEqual([]);
    expect(history.undone.map((entry) => entry.label)).toEqual([
      "show t8 in d-dori",
      "move 1 tab(s) to d-dori",
    ]);
  });

  test("a redo that changes nothing moves its entry back to done", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t1"], "d-dori");
    await workspace.undo();
    core.claim("t1");

    const change = await workspace.redo();

    expect(change).toMatchObject({
      written: false,
      notes: [expect.any(String), expect.stringContaining("passed over")],
    });
    const history = await workspace.history();
    expect(history.done.map((entry) => entry.label)).toEqual(["move 1 tab(s) to d-dori"]);
    expect(history.undone).toEqual([]);
  });
});

describe("the spaces report", () => {
  test("a terminal hc no longer knows is reported unknown and protected, like the person's", async () => {
    const report = await workspaceApi(depsFor(window()), NO_CONFIG).spaces();

    const terminals = report.flatMap((each) => each.tabs.flatMap((one) => one.terminals));
    expect(
      terminals.map(({ address, known, protected: kept }) => ({ address, known, kept })),
    ).toEqual([
      { address: "t1", known: true, kept: false },
      { address: "t5", known: true, kept: true },
      { address: "t6", known: false, kept: true },
    ]);
  });
});
