import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { hostApi, type Control } from "../src/host.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

// #24 acceptance gaps 1 and 2: every workspace, host and typed hc call checks the keys it is
// given, so a misspelled key is a refusal before anything is read or written, never a default.

type Refusal = { readonly kind: string; readonly code: string; readonly hint: string };

const refusalOf = async (work: () => unknown): Promise<Refusal | string> => {
  try {
    await work();
    return "resolved";
  } catch (error) {
    return error instanceof DoritermError
      ? { kind: error.kind, code: error.code, hint: error.hint ?? "" }
      : String(error);
  }
};

// A call with keys absent from its type, the way a caller outside TypeScript types it.
const call = (target: object, name: string, ...args: unknown[]): unknown =>
  Reflect.apply(Reflect.get(target, name), target, args);

const lanes = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [tab("tb-api", "api", "t1"), tab("tb-web", "web", "t2")]),
      space("sp-dori", "api-dori"),
    ],
    terminals: [
      { address: "t1", name: "api" },
      { address: "t2", name: "web" },
    ],
  });

const WRITING: readonly (readonly [string, readonly unknown[], object?])[] = [
  ["ensureSpace", ["x-dori"]],
  ["open", ["/w/new"]],
  ["moveSpace", ["api-dori"], { at: 0 }],
  ["show", ["t1", "api-dori"]],
  ["hide", ["t1"]],
  ["move", [["t1"], "api-dori"]],
  ["renameTab", ["t1", "renamed"]],
  ["renameSpace", ["api-dori", "b-dori"]],
  ["removeSpace", ["api-dori"]],
  ["syncNames", []],
  ["organize", []],
  ["undo", []],
  ["redo", []],
  ["split", ["t1", "t2"]],
  ["movePane", ["t1", "t2"]],
  ["swapPanes", ["t1", "t2"]],
  ["resizePane", ["t1", 0.5]],
  ["equalize", ["tb-api"]],
  ["setAxis", ["tb-api", "column"]],
  ["hidePane", ["t1"]],
];

describe("workspace calls refuse a key they do not take (#24 gap 1)", () => {
  test.each(WRITING)(
    "workspace.%s with { dry: true } is usage and writes nothing",
    async (name, args, options = {}) => {
      const core = lanes();
      const workspace = workspaceApi(depsFor(core), join(scratchDir(), "absent.json"));
      const before = structuredClone(core.value());

      const refused = await refusalOf(() =>
        call(workspace, name, ...args, { ...options, dry: true }),
      );

      expect(refused).toEqual({
        kind: "usage",
        code: "unknown_option",
        hint: expect.stringContaining("dryRun"),
      });
      expect(core.calls().filter((each) => each.method === "doc.set")).toEqual([]);
      expect(core.value()).toEqual(before);
    },
  );

  test.each(["spaces", "history"])(
    "workspace.%s, which only reads, takes the machine alone",
    async (name) => {
      const workspace = workspaceApi(depsFor(lanes()), join(scratchDir(), "absent.json"));

      expect(await refusalOf(() => call(workspace, name, { dryRun: true }))).toEqual({
        kind: "usage",
        code: "unknown_option",
        hint: "it takes on, machine",
      });
    },
  );

  test("the keys a call does take still plan without writing", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), join(scratchDir(), "absent.json"));

    const change = await workspace.ensureSpace("x-dori", { dryRun: true, folder: "lab", at: 0 });

    expect(change.written).toBe(false);
    expect(core.calls().filter((each) => each.method === "doc.set")).toEqual([]);
  });
});

describe("host calls refuse options they do not take (#24 gap 1)", () => {
  test.each(["status", "devices"])(
    "host.%s({ bogus: 1 }) is usage and asks the host nothing",
    async (name) => {
      const asked: unknown[] = [];
      const control: Control = async (request) => {
        asked.push(request);
        return {};
      };
      const dir = scratchDir();
      const host = hostApi(control, { home: dir, env: {}, exists: () => false }, () => dir);

      expect(await refusalOf(() => call(host, name, { bogus: 1 }))).toEqual({
        kind: "usage",
        code: "unknown_option",
        hint: "it takes no options",
      });
      expect(asked).toEqual([]);
    },
  );
});

describe("dt.hc typed calls refuse a param the schema does not name (#24 gap 2)", () => {
  test("terminal.list with machine, or a made-up key, never reaches the core", async () => {
    const core = lanes();
    const dt = connect({ rpc: core.rpc, home: scratchDir(), skillStateDir: scratchDir() });

    const refused = await Promise.all([
      refusalOf(() => call(dt.hc.terminal, "list", { all: true, machine: "box" })),
      refusalOf(() => call(dt.hc, "call", "terminal.list", { bogusKey: 1 })),
    ]);

    for (const each of refused) {
      expect(each).toEqual({
        kind: "usage",
        code: "unknown_option",
        hint: "it takes all, labels",
      });
    }
    expect(core.calls()).toEqual([]);
  });

  test("the params the schema names still pass, and callAny stays unchecked", async () => {
    const core = lanes();
    const dt = connect({ rpc: core.rpc, home: scratchDir(), skillStateDir: scratchDir() });

    const listed = await dt.hc.terminal.list({ all: true });
    const raw = await refusalOf(() => dt.hc.callAny("terminal.list", { bogusKey: 1 }));

    expect(listed.terminals.map((each) => each.address)).toEqual(["t1", "t2"]);
    expect(raw).toBe("resolved");
  });
});
