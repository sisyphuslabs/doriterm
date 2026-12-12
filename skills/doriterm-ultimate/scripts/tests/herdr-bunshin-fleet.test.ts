import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import {
  AmbiguousMachineLookupError,
  BunshinSessionError,
  CapabilityUnavailableError,
  MachineNotFoundError,
  TaskContextRequiredError,
} from "../src/bunshin/errors.ts";
import { rawOf } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const causeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.cause : error),
  );

describe("finding machines", () => {
  const fleet = () => localCore([{ name: "box" }, { name: "Laptop", state: "unreachable" }]);

  test("a machine answers to its alias in any case, its id, and this machine to 'local'", async () => {
    const { bunshin } = fleet();

    const found = await Promise.all(
      ["BOX", "core-box", "local", "self-host"].map((name) => bunshin.machines.get(name)),
    );

    expect(found.map((machine) => machine.alias)).toEqual(["box", "box", "Self-Host", "Self-Host"]);
  });

  test("an unknown name and a query matching several machines fail with bunshin's error classes", async () => {
    const { bunshin } = fleet();

    expect(await causeOf(bunshin.machines.get("ghost"))).toBeInstanceOf(MachineNotFoundError);
    expect(await causeOf(bunshin.machines.find({}))).toBeInstanceOf(AmbiguousMachineLookupError);
    expect(await causeOf(bunshin.machines.find({ os: "plan9" }))).toBeInstanceOf(
      MachineNotFoundError,
    );
  });

  test("a machine that is not connected is listed offline with no host load", async () => {
    const rows = await fleet().bunshin.machines.list();

    expect(
      rows.map((row) => [row.alias, row.state, row.connection, row.host === undefined]),
    ).toEqual([
      ["Self-Host", "online", "direct", false],
      ["box", "online", "relay", false],
      ["Laptop", "offline", "none", true],
    ]);
  });
});

describe("tasks", () => {
  test("without an executor withTask is refused; taskJournal and step need a task", async () => {
    const box = await localCore().bunshin.machines.get("box");

    expect(() => box.withTask("t1")).toThrow(CapabilityUnavailableError);
    expect(() => box.taskJournal()).toThrow(TaskContextRequiredError);
    expect(await box.step("build", () => 1).catch((error: unknown) => error)).toBeInstanceOf(
      TaskContextRequiredError,
    );
  });
});

describe("invoke", () => {
  test("shell passes cwd, env and timeoutMs through", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    const root = realpathSync("/");

    const ran = rawOf(
      await box.invoke("shell", {
        command: "pwd; echo $GREETING",
        cwd: root,
        env: { GREETING: "hi" },
      }),
    );
    const running = core.nextRunning("machine.exec");
    const slow = causeOf(box.invoke("shell", { command: "sleep 20", timeoutMs: 1000 }));
    await running;
    core.expireDeadlines();

    expect(ran["stdout"]).toBe(`${root}\nhi\n`);
    expect(String(await slow)).toContain("timed out");
  });

  test("terminal tools take bunshin's wire arguments and answer in its shapes", async () => {
    const box = await localCore().bunshin.machines.get("box");

    const started = rawOf(await box.invoke("exec_command", { cmd: "sleep 60" }));
    const handleId = String(started["handleId"]);
    const killed = rawOf(await box.invoke("kill_terminal", { handle_id: handleId }));

    expect(started["state"]).toBe("running");
    expect(killed).toMatchObject({ handleId, state: "task-failed", reason: "killed" });
  });
});
