import { expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { toBase64 } from "../src/json.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { fakeCore } from "./support/fake-core.ts";

const statsOf = (memoryFreePct: number) => ({
  code: 0,
  stdout: toBase64(
    `os=Linux\ncores=4\nload1=1\nmemTotalKb=1000000\nmemAvailKb=${Math.round(
      (1000000 * memoryFreePct) / 100,
    )}\ndiskTotalKb=1000000000\ndiskAvailKb=${100 * 1048576}\n`,
  ),
  stderr: "",
  ms: 1,
});

test("the command line serves machines propose with the same proposal", async () => {
  const core = fakeCore({
    machines: [{ name: "alpha", state: "connected" }],
    exec: (machine) => statsOf(machine === undefined ? 10 : 60),
  });
  const out: string[] = [];
  const err: string[] = [];

  const code = await runCli(
    doritermSurface(connect({ rpc: core.rpc })),
    ["machines", "propose", "--json", '{"on":"local"}'],
    { out: (text) => out.push(text), err: (text) => err.push(text) },
  );

  expect(code).toBe(0);
  expect(JSON.parse(out.join("\n"))).toMatchObject({
    on: "local",
    verdict: "full",
    proposal: { machine: "alpha" },
  });
});
