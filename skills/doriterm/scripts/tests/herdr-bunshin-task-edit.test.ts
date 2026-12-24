import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invokeCall, type TerminalCalls } from "../src/bunshin/invoke.ts";
import { hcClient } from "../src/hc/client.ts";
import { caught } from "./support/fake-endpoint.ts";
import { line, rig, table } from "./support/endpoint-rig.ts";
import { localCore } from "./support/local-core.ts";

const none = () => Promise.reject(new Error("unused"));
const noTerminals: TerminalCalls = {
  exec_command: none,
  write_stdin: none,
  wait_for_command: none,
  kill_terminal: none,
};

/** A machine whose executor is the real dispatcher and ledger over a local core. */
const machine = async (content: string) => {
  const files = localCore();
  const remote = { hc: hcClient(files.rpc), on: "box", alias: "box" };
  const op = (name: "fs.read" | "fs.write" | "fs.edit") => (args: unknown) =>
    invokeCall(remote, name, args, noTerminals, Date.now);
  const parts = rig(
    table({ "fs.read": op("fs.read"), "fs.write": op("fs.write"), "fs.edit": op("fs.edit") }),
  );
  const client = localCore(
    [{ name: "box" }],
    {},
    {
      executor: "auto",
      transport: () => async (request) => (await parts.dispatch(line(request))).reply,
    },
  );
  const path = join(files.home("box"), "conf");
  writeFileSync(path, content);
  const box = await client.bunshin.machines.get("box");
  return { box, path, content: () => readFileSync(path, "utf8") };
};

describe("files.edit in a task is one op of its ledger", () => {
  test.each([
    ["one after the other", false],
    ["at the same time", true],
  ])("two drives %s edit the file once and answer the same", async (_case, together) => {
    const { box, path, content } = await machine("port=1\n");
    const drive = () =>
      box.withTask("grow").files.edit(path, { oldText: "port", newText: "port_a" });

    const first = drive();
    if (!together) await first;
    const answers = await Promise.all([first, drive()]);

    expect(answers).toEqual([
      { path, bytes: 9 },
      { path, bytes: 9 },
    ]);
    expect(content()).toBe("port_a=1\n");
  });

  test("a refused edit is usage as outside a task, changes nothing, and is refused again", async () => {
    const { box, path, content } = await machine("a a\n");
    const drive = () =>
      caught(box.withTask("twice").files.edit(path, { oldText: "a", newText: "b" }));

    const outside = await caught(box.files.edit(path, { oldText: "a", newText: "b" }));
    const refused = [await drive(), await drive()];

    const { kind, code, hint } = Object.assign({ kind: "", code: "", hint: "" }, outside);
    expect([kind, code]).toEqual(["usage", "edit_failed"]);
    expect(refused).toMatchObject([
      { kind, code, hint },
      { kind, code, hint },
    ]);
    expect(content()).toBe("a a\n");
  });
});
