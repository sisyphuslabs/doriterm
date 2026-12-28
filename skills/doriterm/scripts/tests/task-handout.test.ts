import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { CORE_WORDS, taskIn, taskMesh } from "./support/task-mesh.ts";

const DONE = { state: "completed", summary: "fixed it", paths: ["/srv/out.md"] } as const;

describe("handing out", () => {
  test.each([
    ["starts", "local"],
    ["starts", "far"],
    ["sends to", "local"],
    ["sends to", "far"],
  ] as const)(
    "%s a worker (%s) and keeps the secret and its place to the two users",
    async (how, where) => {
      const mesh = taskMesh();
      const side = where === "local" ? "ay" : "bee";
      const at = where === "local" ? "" : "bee/";
      if (how === "sends to") mesh.put(side, "t1", { pid: 5, argv: ["claude"] });
      await mesh
        .client("ay")
        .handOut(
          "Fix it.",
          how === "starts"
            ? { run: ["claude"], on: at === "" ? "local" : "bee" }
            : { to: `${at}t1` },
        );

      const given = mesh.given(side, "t1");
      const id = taskIn(given);
      const { secret } = JSON.parse(readFileSync(join(mesh.homes[side], "tickets", id), "utf8"));
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(given).toContain(`'/opt/bun' '/opt/my skill/cli.ts' agents report --task ${id} `);
      const commands = mesh.execs.map(({ params }) => [params["line"], params["env"]]);
      for (const seen of [mesh.shown(side), mesh.stored(side), JSON.stringify(commands)]) {
        expect(seen).not.toContain(secret);
        expect(seen).not.toContain("tickets");
      }
      expect(statSync(join(mesh.homes.ay, "tasks", id)).mode & 0o777).toBe(0o600);
    },
  );

  test("to a machine where no worker could report hands out nothing", async () => {
    const mesh = taskMesh();
    mesh.state.skill = false;

    await expect(mesh.client("ay").handOut("x", { run: ["omo"], on: "bee" })).rejects.toMatchObject(
      {
        kind: "unsupported",
        code: "no_report_command",
      },
    );

    expect(mesh.stored("bee")).toBe("null");
  });

  test("that the core refused leaves no record, and one whose reply was lost is found again", async () => {
    const mesh = taskMesh();
    const asker = mesh.client("ay");
    mesh.state.start = "refuse";
    await expect(asker.handOut("x", { run: ["nosuch"], on: "bee" })).rejects.toMatchObject({
      code: "spawn_failed",
    });
    expect(await asker.tasks({ on: "bee" })).toEqual([]);
    expect(readdirSync(join(mesh.homes.bee, "tickets"))).toEqual([]);

    mesh.state.start = "lose reply";
    await expect(asker.handOut("x", { run: ["omo"], on: "bee" })).rejects.toMatchObject({
      code: "handed_unclear",
    });

    const [row] = await mesh.client("ay").tasks({ on: "bee" });
    expect(await mesh.client("ay").result(row?.task ?? "")).toMatchObject({
      state: "unknown",
      evidence: expect.stringContaining("its label is on bee/t1"),
    });
  });

  test("whose ticket could not be written hands out nothing and keeps nothing", async () => {
    const mesh = taskMesh();
    mesh.state.tickets = false;

    await expect(mesh.client("ay").handOut("x", { run: ["omo"] })).rejects.toMatchObject({
      code: "ticket_not_written",
    });

    expect(mesh.shown("ay")).toBe("[]");
    expect(await mesh.client("ay").tasks()).toEqual([]);
  });

  test("says what went wrong by its code, never in the core's words", async () => {
    const mesh = taskMesh();
    const asker = mesh.client("ay");
    const failures: unknown[] = [];
    const run = (): Promise<unknown> =>
      asker
        .handOut("x", { run: ["omo"], on: "bee" })
        .catch((error: unknown) => failures.push(error));
    mesh.state.start = "refuse";
    await run();
    mesh.state.start = "lose reply";
    await run();
    mesh.state.tickets = false;
    await run();
    mesh.state.linked = false;
    await run();

    expect(failures).toHaveLength(4);
    for (const error of failures) {
      if (!(error instanceof DoritermError)) throw error;
      expect(`${error.message} ${error.hint}`).not.toContain(CORE_WORDS);
      expect(error.message).toMatch(/spawn_failed|unavailable|exit 1/);
    }
  });

  test.each([
    ["protected", "a person opened", "do it", { to: "bee/t3" }],
    ["finished", "ended", "do it", { to: "bee/t4" }],
    ["bad_options", "is given nothing to do", " \n", { to: "bee/t1" }],
    ["bad_options", "is started for nothing", "", { run: ["claude"], on: "bee" }],
  ] as const)(
    "is refused as %s, with nothing run or written, for one that %s",
    async (code, _name, task, to) => {
      const mesh = taskMesh();
      mesh.put("bee", "t1", { pid: 5, reported: true, turn: 3, status: { state: "idle" } });
      mesh.put("bee", "t3", { pid: 7, name: "opened-1" });
      mesh.put("bee", "t4", { state: "finished", exit_code: 0 });

      await expect(mesh.client("ay").handOut(task, to)).rejects.toMatchObject({ code });

      expect(mesh.execs).toEqual([]);
      expect([readdirSync(mesh.homes.ay), readdirSync(mesh.homes.bee)]).toEqual([[], []]);
    },
  );

  test("to one that runs reaches it between turns only", async () => {
    const mesh = taskMesh();
    mesh.put("bee", "t1", { pid: 5, reported: true, turn: 3, status: { state: "idle" } });
    mesh.put("bee", "t2", { pid: 6, reported: true, status: { state: "working" } });
    const asker = mesh.client("ay");

    const { task } = await asker.handOut("more", { to: "bee/t1" });
    await expect(asker.handOut("more", { to: "bee/t2" })).rejects.toMatchObject({
      code: "worker_busy",
    });

    expect((await asker.tasks({ on: "bee" })).map((row) => row.task)).toEqual([task]);
    await mesh.client("bee", "t1").report({ task: taskIn(mesh.given("bee", "t1")), ...DONE });
    expect(await asker.result(task)).toMatchObject({ address: "bee/t1", state: "completed" });
  });
});

test.each(["done", "idle", "error"])(
  "a worker that rests at %s takes another task",
  async (state) => {
    const mesh = taskMesh();
    mesh.put("ay", "t1", { pid: 5, reported: true, turn: 1, status: { state } });

    expect(await mesh.client("ay").handOut("-v is broken", { to: "t1" })).toMatchObject({
      address: "t1",
    });
    expect(mesh.given("ay", "t1")).toStartWith(" -v is broken");
  },
);
