import { expect, test } from "bun:test";
import { join } from "node:path";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const window = () => {
  const core = fakeCore({
    spaces: [space("sp-one", "one-dori"), space("sp-two", "two-dori")],
    terminals: [{ address: "t1", name: "lane" }],
  });
  return { core, workspace: workspaceApi(depsFor(core), join(scratchDir(), "absent.json")) };
};

test("a terminal shown in one space is not shown again in another; move takes it there", async () => {
  const { core, workspace } = window();
  await workspace.show("t1", "one-dori");

  await expect(workspace.show("t1", "two-dori")).rejects.toMatchObject({
    code: "usage",
    message: "t1 is already shown in one-dori",
  });

  expect(shape(core.value())).toEqual({ "one-dori": ["lane"], "two-dori": [] });
  await workspace.move(["t1"], "two-dori");
  expect(shape(core.value())).toEqual({ "one-dori": [], "two-dori": ["lane"] });
});

test("a show that loses the race to a tab in another space adds no second one", async () => {
  const { core, workspace } = window();
  core.raceOnce((value) => ({
    ...value,
    spaces: [
      space("sp-one", "one-dori", [tab("tb-app", "app", "t1")]),
      space("sp-two", "two-dori"),
    ],
  }));

  await expect(workspace.show("t1", "two-dori")).rejects.toMatchObject({ code: "usage" });

  expect(shape(core.value())).toEqual({ "one-dori": ["app"], "two-dori": [] });
});

test("a terminal that has ended is not shown: the app would close its tab", async () => {
  const core = fakeCore({
    spaces: [space("sp-one", "one-dori")],
    terminals: [{ address: "t9", name: "old-lane", state: "finished" }],
  });
  const workspace = workspaceApi(depsFor(core), join(scratchDir(), "absent.json"));

  await expect(workspace.show("t9", "one-dori")).rejects.toMatchObject({
    kind: "wrong_state",
    code: "finished",
  });

  expect(shape(core.value())).toEqual({ "one-dori": [] });
});
