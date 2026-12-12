import { coreError } from "../../src/errors.ts";
import { rawOf, text } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { asHcAnswers, execReply, machineRow } from "./hc-shapes.ts";

export type Exec = { readonly on: string; readonly line: string; readonly input: string };

export type Known = { name: string; target: string };

export const fakeHc = (
  home: string,
  env: Readonly<Record<string, string>>,
  execs: Exec[],
  known: Known[],
  rmFails: boolean,
): Rpc =>
  asHcAnswers(async (method, params = {}) => {
    if (method === "machine.list")
      return {
        machines: known.map(({ name, target }) => machineRow(name, { target, via: false })),
      };
    if (method === "machine.add") {
      if (text(params, "target")?.startsWith("unreachable") === true)
        throw coreError("unavailable", "ssh: connect timed out");
      known.push({ name: text(params, "name") ?? "", target: text(params, "target") ?? "" });
      return machineRow(text(params, "name") ?? "", { target: text(params, "target") ?? "" });
    }
    if (method === "machine.rm") {
      if (rmFails) throw coreError("unavailable", "hc lost the machine table");
      known.splice(
        known.findIndex((each) => each.name === text(params, "machine")),
        1,
      );
      return { removed: text(params, "machine") };
    }
    if (method !== "machine.exec") throw coreError("hc_error", `the fake hc has no ${method}`);
    const line = text(params, "line") ?? "";
    const input = Buffer.from(text(params, "input") ?? "", "base64").toString();
    execs.push({ on: text(params, "on") ?? "", line, input });
    const child = Bun.spawn(["/bin/sh", "-c", line], {
      env: { ...env, ...rawStrings(params["env"]) },
      cwd: home,
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).bytes(),
      new Response(child.stderr).bytes(),
      child.exited,
    ]);
    return execReply({
      code,
      stdout: Buffer.from(stdout).toString("base64"),
      stderr: Buffer.from(stderr).toString("base64"),
    });
  });

const rawStrings = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(rawOf(value)).flatMap(([key, item]): [string, string][] =>
      typeof item === "string" ? [[key, item]] : [],
    ),
  );
