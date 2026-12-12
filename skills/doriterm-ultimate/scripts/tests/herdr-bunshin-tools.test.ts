import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BunshinSessionError, CapabilityUnavailableError } from "../src/bunshin/errors.ts";
import { isKind } from "../src/errors.ts";
import { count, rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const causeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.cause : error),
  );

const boxed = async () => {
  const core = localCore();
  return { core, box: await core.bunshin.machines.get("box") };
};

describe("terminals a person opened", () => {
  test("one named by handle_id can be read, but not typed into, killed or removed", async () => {
    const { core, box } = await boxed();
    const started = rawOf(
      await core.rpc("terminal.run", {
        line: "read x",
        on: "box",
        name: "opened-1",
      }),
    );
    const handle_id = text(started, "address") ?? "";

    const typed = await causeOf(box.write_stdin({ handle_id, data: "hello\n" }));
    const killed = await causeOf(box.kill_terminal({ handle_id }));
    const looked = rawOf(await box.wait_for_command({ handle_id, until: ["running"] }));
    const running = core.runningTerminals();
    await core.rpc("terminal.kill", { terminal: handle_id });
    const ended = rawOf(await box.wait_for_command({ handle_id }));

    expect([isKind(typed, "protected"), isKind(killed, "protected")]).toEqual([true, true]);
    expect([looked["state"], running]).toEqual(["running", 1]);
    expect([ended["state"], core.liveTerminals()]).toEqual(["killed", 1]);
  });
});

describe("another's terminals", () => {
  test("reading a finished terminal this client did not start leaves it on the core", async () => {
    const { core, box } = await boxed();
    const started = rawOf(await core.rpc("terminal.run", { line: "echo other", on: "box" }));
    const handle_id = text(started, "address") ?? "";

    const ended = rawOf(await box.wait_for_command({ handle_id }));

    expect([ended["state"], core.liveTerminals()]).toEqual(["exited", 1]);
  });
});

describe("terminal tools follow bunshin's arguments", () => {
  test("wait_for_command honours until and refuses last_seq; write_stdin honours expectActivityMs", async () => {
    const { box } = await boxed();
    const handle_id = String(
      rawOf(await box.exec_command({ cmd: "read x; echo got:$x" }))["handleId"],
    );

    const waited = rawOf(await box.wait_for_command({ handle_id, until: ["running"] }));
    const resumed = await causeOf(box.wait_for_command({ handle_id, last_seq: 3 }));
    const wrote = rawOf(await box.write_stdin({ handle_id, data: "hi\n", expectActivityMs: 1000 }));

    expect(waited["state"]).toBe("running");
    expect(resumed).toBeInstanceOf(CapabilityUnavailableError);
    expect([wrote["stdinEffect"], wrote["output"]]).toEqual([
      { observed: true, acceptedBytes: 3 },
      "got:hi\r\n",
    ]);
  });

  test("process.info with handleId describes that terminal's process", async () => {
    const { core, box } = await boxed();
    const handleId = String(rawOf(await box.exec_command({ cmd: "sleep 60" }))["handleId"]);

    const info = rawOf(await box.invoke("process.info", { handleId }));
    const pid = count(rawOf(await core.rpc("terminal.get", { terminal: handleId })), "pid");
    await box.kill_terminal({ handle_id: handleId });

    expect(info["pid"]).toBe(pid);
  });

  test("fs.write takes bunshin's base64 bytes and create_parent_dirs", async () => {
    const { core, box } = await boxed();
    const path = join(core.home("box"), "new", "hi.txt");

    await box.invoke("fs.write", { path, bytes: "aGk=", create_parent_dirs: true });

    expect(readFileSync(path, "utf8")).toBe("hi");
  });
});

describe("what hc cannot carry is said, not dropped", () => {
  test("listTools gives bunshin's descriptor fields", async () => {
    const { core } = await boxed();

    const tools = await core.bunshin.listTools("box");
    const write = tools.find((tool) => tool.name === "fs.write");

    expect(tools.every((tool) => tool.capability === tool.name && tool.description !== "")).toBe(
      true,
    );
    expect(write?.inputSchema).toMatchObject({
      type: "object",
      required: ["path"],
      oneOf: [{ required: ["bytes"] }, { required: ["artifact"] }],
    });
  });

  test("a connected machine whose probe fails stays online, with its facts unknown", async () => {
    const core = localCore();
    core.failNext("machine.exec");

    const rows = await core.bunshin.machines.list();
    const ran = await core.bunshin.machines.fanout("all", () => Promise.resolve(1));

    expect(rows.map((row) => row.state)).toEqual(["online", "online"]);
    expect(rows.filter((row) => row.host === undefined).map((row) => row.os)).toEqual(["unknown"]);
    expect([ran.fulfilled.length, ran.skipped]).toEqual([2, []]);
  });
});

describe("invoke wire options hc cannot carry", () => {
  const sessionCause = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
      () => "resolved",
      (error: unknown) =>
        error instanceof BunshinSessionError ? error.cause : "not a session error",
    );

  test("fs.write with an artifact reference", async () => {
    const { core, box } = await boxed();
    const path = join(core.home("box"), "art.txt");

    const cause = await sessionCause(
      box.invoke("fs.write", { path, artifact: { sha256: "0".repeat(64), size: 1 } }),
    );

    expect(cause).toBeInstanceOf(CapabilityUnavailableError);
    expect(existsSync(path)).toBe(false);
  });
});
