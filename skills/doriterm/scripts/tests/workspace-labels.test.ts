import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { coreError } from "../src/errors.ts";
import type { Journal } from "../src/journal.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const lanes = (answers?: Parameters<typeof fakeCore>[0]["answers"]) =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [tab("tb-web", "web", "t2")]),
      space("sp-dori", "api-dori"),
      space("sp-none", ""),
    ],
    terminals: [{ address: "t2", name: "web" }],
    ...(answers === undefined ? {} : { answers }),
  });

const PLACED = { space: "api-dori", workspace: "api-dori", where: "api-dori / web" };

describe("the labels that say where a lane is shown", () => {
  test("a tab renamed to nothing loses its where label and keeps its space", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t2"], "api-dori");
    expect(core.labelsOf("t2")).toEqual(PLACED);

    await workspace.renameTab("t2", "");

    expect(core.labelsOf("t2")).toEqual({ space: "api-dori", workspace: "api-dori" });
  });

  test("a lane moved into the unnamed space loses all three labels", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t2"], "api-dori");

    await workspace.move(["t2"], "");

    expect(core.labelsOf("t2")).toEqual({});
  });

  test("a hidden lane loses all three labels", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t2"], "api-dori");

    await workspace.hide("t2");

    expect(core.labelsOf("t2")).toEqual({});
  });
});

test("a lane one session hides while another shows it elsewhere keeps the labels of where it is", async () => {
  const core = lanes();
  const labelling = Promise.withResolvers<void>();
  const mayLabel = Promise.withResolvers<void>();
  const slow = workspaceApi(
    {
      ...depsFor(core),
      rpc: async (method, params) => {
        if (method === "terminal.label") {
          labelling.resolve();
          await mayLabel.promise;
        }
        return core.rpc(method, params);
      },
    },
    NO_CONFIG,
  );
  const fast = workspaceApi(depsFor(core), NO_CONFIG);
  await fast.renameTab("t2", "site");

  const hidden = slow.hide("t2");
  await labelling.promise;
  await fast.show("t2", "api-dori", { name: "web" });
  mayLabel.resolve();
  await hidden;

  expect(core.labelsOf("t2")).toEqual(PLACED);
});

describe("a failure after the document was written", () => {
  test("a label failure is reported in the notes of a change that is still written", async () => {
    const core = lanes({
      "terminal.label": () => {
        throw coreError("finished", "the terminal finished");
      },
    });

    const change = await workspaceApi(depsFor(core), NO_CONFIG).move(["t2"], "api-dori");

    expect(change.written).toBe(true);
    expect(change.notes).toEqual([expect.stringContaining("labels were not updated")]);
    expect(shape(core.value())).toMatchObject({ Home: [], "api-dori": ["web"] });
  });

  test("a journal failure is reported in the notes, with what it means for undo", async () => {
    const core = lanes();
    const journal: Journal = {
      record: () => Promise.reject(new Error("disk full")),
      stacks: () => Promise.resolve({ done: [], undone: [] }),
      markUndone: () => Promise.resolve(),
      markRedone: () => Promise.resolve(),
      inTurn: (step) => step(),
    };

    const change = await workspaceApi({ rpc: core.rpc, journal }, NO_CONFIG).move(
      ["t2"],
      "api-dori",
    );

    expect(change.written).toBe(true);
    expect(change.notes).toEqual([expect.stringMatching(/not journaled \(disk full\).*undo/)]);
    expect(core.labelsOf("t2")).toEqual(PLACED);
  });
});
