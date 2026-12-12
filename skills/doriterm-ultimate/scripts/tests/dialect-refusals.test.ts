import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { BunshinError } from "../src/bunshin/errors.ts";
import { DoritermError } from "../src/errors.ts";
import { localCore } from "./support/local-core.ts";

type Refusal = { readonly kind: string; readonly hint: string };

const refusalOf = async (work: () => unknown): Promise<Refusal | string> => {
  try {
    await work();
    return "resolved";
  } catch (error) {
    return error instanceof DoritermError || error instanceof BunshinError
      ? { kind: error.kind, hint: error.hint ?? "" }
      : String(error);
  }
};

const handles = async () => {
  const core = localCore();
  const dt = connect({ rpc: core.rpc });
  const box = await dt.machines.get("box");
  const m = await core.bunshin.machines.get("box");
  return { dt, bunshin: core.bunshin, sdks: { dt: box, "herdr-bunshin": m } };
};

// A call on a handle that is absent from its type, the way a caller outside TypeScript types it.
const call = (target: object, name: string, ...args: unknown[]): unknown =>
  Reflect.apply(Reflect.get(target, name), target, args);

const SDKS = ["dt", "herdr-bunshin"] as const;

describe("options a call does not take are refused with the canonical key (#24 section 7)", () => {
  const ROWS: readonly (readonly [Record<string, unknown>, string])[] = [
    [{ timeout: 30 }, "timeoutSeconds"],
    [{ timeout_ms: 30_000 }, "timeoutSeconds"],
    [{ envs: { A: "1" } }, "env"],
    [{ workdir: "/" }, "cwd"],
    [{ workingDir: "/" }, "cwd"],
    [{ input: "x" }, "stdin"],
    [{ background: true }, "spawn"],
    [{ detached: false }, "spawn"],
  ];
  test.each(SDKS.flatMap((sdk) => ROWS.map(([options, hint]) => [sdk, options, hint] as const)))(
    '%s exec("true", %o) is usage naming %s',
    async (sdk, options, hint) => {
      const box = (await handles()).sdks[sdk];

      const refused = await refusalOf(() => call(box, "exec", "true", options));

      expect(refused).toMatchObject({ kind: "usage", hint: expect.stringContaining(hint) });
    },
  );

  test.each(SDKS)("%s files.edit with another SDK's keys names oldText", async (sdk) => {
    const box = (await handles()).sdks[sdk];
    const edits = [
      { oldString: "a", newString: "b" },
      { find: "a", replace: "b" },
    ];

    const refused = await Promise.all(
      edits.map((edit) => refusalOf(() => call(box.files, "edit", "/f", edit))),
    );

    for (const each of refused) {
      expect(each).toMatchObject({ kind: "usage", hint: expect.stringContaining("oldText") });
    }
  });

  test("machines.fanout, wait and files.read refuse what they do not take", async () => {
    const { dt, bunshin, sdks } = await handles();
    const m = sdks["herdr-bunshin"];
    const term = await m.spawn("true");

    const refused = await Promise.all([
      refusalOf(() => call(dt.machines, "fanout", "all", () => 1, { timeout: 5 })),
      refusalOf(() => call(bunshin.machines, "fanout", "all", () => 1, { timeout: 5 })),
      refusalOf(() => call(term, "wait", { until: ["exited"], timeout: 1 })),
      refusalOf(() => call(sdks.dt.files, "read", "/f", { from: 1 })),
    ]);

    expect(refused.map((each) => (typeof each === "string" ? each : each.kind))).toEqual([
      "usage",
      "usage",
      "usage",
      "usage",
    ]);
    expect(refused.map((each) => (typeof each === "string" ? each : each.hint))).toEqual([
      expect.stringContaining("timeoutSeconds"),
      expect.stringContaining("timeoutSeconds"),
      expect.stringContaining("timeoutSeconds"),
      expect.stringContaining("startLine"),
    ]);
    await term.wait();
  });
});

describe("frequent wrong guesses fail with the right name (#24 section 7)", () => {
  const ON_BOX: readonly (readonly [string, string, string])[] = [
    ["run", "usage", "exec"],
    ["shell", "usage", "exec"],
    ["execFile", "usage", "exec"],
    ["readFile", "usage", "files.read"],
    ["writeFile", "usage", "files.write"],
    ["editFile", "usage", "files.edit"],
    ["rm", "usage", "files.delete"],
    ["suspend", "unsupported", "exec"],
    ["halt", "unsupported", "exec"],
    ["destroy", "unsupported", "exec"],
    ["kill", "unsupported", "exec"],
    ["remove", "unsupported", "exec"],
    ["terminate", "unsupported", "exec"],
    ["clone", "unsupported", "exec"],
    ["start", "unsupported", "exec"],
  ];
  test.each(SDKS.flatMap((sdk) => ON_BOX.map((row) => [sdk, ...row] as const)))(
    "%s box.%s() is %s and names %s",
    async (sdk, name, kind, hint) => {
      const box = (await handles()).sdks[sdk];

      expect(await refusalOf(() => call(box, name, "x"))).toEqual({
        kind,
        hint: expect.stringContaining(hint),
      });
      expect(Object.keys(box)).not.toContain(name);
    },
  );

  test.each(SDKS)("%s box.fs and box.commands throw as soon as they are read", async (sdk) => {
    const box = (await handles()).sdks[sdk];

    expect(await refusalOf(() => Reflect.get(box, "fs"))).toMatchObject({ kind: "usage" });
    expect(await refusalOf(() => Reflect.get(box, "commands"))).toMatchObject({ kind: "usage" });
  });

  test.each(SDKS.flatMap((sdk) => ["remove", "rm", "makeDir"].map((name) => [sdk, name] as const)))(
    "%s box.files.%s() is usage",
    async (sdk, name) => {
      const box = (await handles()).sdks[sdk];

      expect(await refusalOf(() => call(box.files, name, "/x"))).toMatchObject({ kind: "usage" });
    },
  );

  test.each([
    ["create", "machines."],
    ["list", "machines.list"],
    ["get", "machines.get"],
    ["getMachine", "machines.get"],
    ["listMachines", "machines.list"],
  ])("x.%s() on either client is usage naming %s", async (name, hint) => {
    const { dt, bunshin } = await handles();

    for (const client of [dt, bunshin]) {
      expect(await refusalOf(() => call(client, name))).toEqual({
        kind: "usage",
        hint: expect.stringContaining(hint),
      });
    }
  });

  test.each(["exec", "run", "shell"])("dt.hc.%s() is usage naming box.exec", async (name) => {
    const { dt } = await handles();

    expect(await refusalOf(() => call(dt.hc, name, "true"))).toEqual({
      kind: "usage",
      hint: expect.stringContaining("box.exec"),
    });
  });

  test.each(SDKS)(
    "%s: a machine before machines.get(...) is awaited says to await it",
    async (sdk) => {
      const { dt, bunshin } = await handles();
      const pending = sdk === "dt" ? dt.machines.get("box") : bunshin.machines.get("box");

      const refused = await Promise.all([
        refusalOf(() => call(pending, "exec", "true")),
        refusalOf(() => call(pending, "spawn", "true")),
        refusalOf(() => Reflect.get(pending, "files")),
      ]);

      for (const each of refused) {
        expect(each).toEqual({ kind: "usage", hint: expect.stringContaining("await") });
      }
      expect((await pending).files).toBeDefined();
    },
  );
});
