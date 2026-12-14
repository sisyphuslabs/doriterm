import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { localCore } from "./support/local-core.ts";

const rig = () => {
  const core = localCore([
    { name: "box" },
    { name: "boom" },
    { name: "off", state: "unreachable" },
  ]);
  return { core, dt: connect({ rpc: core.rpc }) };
};

type Outcome = {
  readonly fulfilled: readonly { readonly machine: unknown; readonly value: unknown }[];
  readonly rejected: readonly { readonly machine: unknown; readonly error: unknown }[];
  readonly skipped?: readonly unknown[];
};

const plain = ({ fulfilled, rejected, skipped }: Outcome) => ({
  fulfilled,
  rejected: rejected.map(({ machine, error }) => ({
    machine,
    error: error instanceof Error ? error.message : error,
  })),
  skipped,
});

const echo = async (name: string, exec: (line: string) => Promise<{ stdout: string }>) => {
  if (name === "boom") throw new Error("boom");
  return (await exec("echo hi")).stdout;
};

describe("one fan-out result (#24 section 5)", () => {
  test("dt and herdr-bunshin name each machine and give each skipped one a reason", async () => {
    const { core, dt } = rig();
    const names = ["box", "boom", "off"];

    const fromDt = await dt.machines.fanout(names, (box) =>
      echo(box.name, (line) => box.exec(line)),
    );
    const fromBunshin = await core.bunshin.machines.fanout(names, (m) =>
      echo(m.alias, (line) => m.exec(line)),
    );

    const ran = {
      fulfilled: [{ machine: "box", value: "hi\n" }],
      rejected: [{ machine: "boom", error: "boom" }],
    };
    expect(plain(fromDt)).toEqual({ ...ran, skipped: [{ machine: "off", reason: "unreachable" }] });
    expect(plain(fromBunshin)).toEqual({
      ...ran,
      skipped: [{ machine: "off", reason: "offline" }],
    });
  });

  test("skipped is an empty list when nothing was skipped, in both", async () => {
    const { core, dt } = rig();

    const fromDt = await dt.machines.fanout(["box"], () => Promise.resolve(1));
    const fromBunshin = await core.bunshin.machines.fanout(["box"], () => Promise.resolve(1));

    expect([fromDt.skipped, fromBunshin.skipped]).toEqual([[], []]);
  });

  test("machines stats on the command line keeps each machine's row under value", async () => {
    const { dt } = rig();
    const out: string[] = [];

    const code = await runCli(
      doritermSurface(dt),
      ["machines", "stats", "--json", '{"on":["box","off"]}'],
      { out: (text) => out.push(text), err: (text) => out.push(text) },
    );
    const printed: Outcome = JSON.parse(out.join("\n"));

    expect(code).toBe(0);
    expect(printed.fulfilled.map((row) => Object.keys(row))).toEqual([["machine", "value"]]);
    expect(printed.fulfilled[0]?.value).toMatchObject({ cores: expect.any(Number) });
    expect([printed.rejected, printed.skipped]).toEqual([
      [],
      [{ machine: "off", reason: "unreachable" }],
    ]);
  });
});
