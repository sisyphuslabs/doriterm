import { coreError, DoritermError } from "../../src/errors.ts";
import { rawOf, text } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { asHcAnswers, execReply, machineRow } from "./hc-shapes.ts";
import { waitedSeconds } from "./waited.ts";

export type Exec = { readonly on: string; readonly line: string; readonly input: string };

export type Known = { name: string; target: string };

export type Faults = {
  readonly rmFails: boolean;
  /**
   * The connection closes before the add's reply: "lost" when hc has the machine by then, "late"
   * when hc is still dialing it, so that it is listed only after the caller tried to remove it.
   */
  readonly addReply: "kept" | "lost" | "late";
};

export const fakeHc = (
  home: string,
  env: Readonly<Record<string, string>>,
  execs: Exec[],
  known: Known[],
  faults: Faults,
): Rpc => {
  const dialing: Known[] = [];
  return asHcAnswers(async (method, params = {}) => {
    if (method === "machine.list")
      return {
        machines: known.map(({ name, target }) => machineRow(name, { target, via: false })),
      };
    if (method === "machine.add") {
      if (text(params, "target")?.startsWith("unreachable") === true)
        throw coreError("unavailable", "ssh: connect timed out");
      const added = { name: text(params, "name") ?? "", target: text(params, "target") ?? "" };
      (faults.addReply === "late" ? dialing : known).push(added);
      if (faults.addReply !== "kept")
        throw new DoritermError(
          "hc_failed",
          "hc machine.add: the connection closed before a reply",
          "read the state before you repeat it",
        );
      return machineRow(added.name, { target: added.target });
    }
    if (method === "machine.rm") {
      if (faults.rmFails) throw coreError("unavailable", "hc lost the machine table");
      const at = known.findIndex((each) => each.name === text(params, "machine"));
      known.push(...dialing.splice(0));
      if (at < 0)
        throw coreError("machine_unknown", `unknown machine "${text(params, "machine")}"`);
      known.splice(at, 1);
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
    // hc ends an exec whose seconds are up and gives no exit code (0.1.23).
    if (waitedSeconds(home) > Number(params["timeout"]))
      return execReply({ code: null, signal: 15, timed_out: true });
    return execReply({
      code,
      stdout: Buffer.from(stdout).toString("base64"),
      stderr: Buffer.from(stderr).toString("base64"),
    });
  });
};

const rawStrings = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(rawOf(value)).flatMap(([key, item]): [string, string][] =>
      typeof item === "string" ? [[key, item]] : [],
    ),
  );
