import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Raw } from "../src/json.ts";
import { sessionsApi } from "../src/sessions.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { scratchDir } from "./support/scratch.ts";

const stopped = (address: string, argv: readonly string[], reason: string): Raw =>
  terminalRow(address, { argv, cwd: "/srv/api", state: "finished", reason, finished_ms: 5 });

const setup = (commands?: readonly (readonly string[])[]) => {
  const removed: unknown[] = [];
  // hc lists the terminals restore starts beside the stopped ones.
  const started = (): readonly Raw[] => core.addresses().map((address) => terminalRow(address));
  const core: ReturnType<typeof fakeCore> = fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-api", "api", "t4")])],
    answers: {
      "terminal.list": () => ({
        terminals: commands?.map((argv, at) => stopped(`t${at}`, argv, "server_stop")) ?? [
          stopped("t4", ["bash"], "stopped_by_restart"),
          stopped("t6", ["env", "PORT=3000", "bun", "run", "dev"], "server_stop"),
          stopped("t7", ["make"], "exited"),
          ...started(),
        ],
        hidden_finished: 0,
        machines: [],
      }),
      "terminal.read": (params) => ({ text: `last lines of ${String(params["terminal"])}` }),
      "terminal.rm": (params) => {
        removed.push(params["terminal"]);
        return { removed: params["terminal"] };
      },
    },
  });
  const deps = depsFor(core);
  return { core, deps, removed, sessions: sessionsApi(deps, "t9") };
};

const runs = (core: ReturnType<typeof fakeCore>) =>
  core
    .calls()
    .filter((call) => call.method === "terminal.run")
    .map((call) => call.params);

test("list names the terminals a restart stopped, with the pane that showed them; an ordinary exit stays out", async () => {
  const { sessions } = setup();
  expect(await sessions.list()).toEqual([
    {
      address: "t4",
      name: "bash",
      machine: "local",
      folder: "/srv/api",
      command: ["bash"],
      endedMs: 5,
      rerun: true,
      pane: "local/tb-api/p-tb-api",
    },
    {
      address: "t6",
      name: "bun",
      machine: "local",
      folder: "/srv/api",
      command: ["env", "PORT=3000", "bun", "run", "dev"],
      endedMs: 5,
      rerun: false,
    },
  ]);
});

test("only an agent or a shell given nothing to run re-runs; a script or a command is typed", async () => {
  const { sessions } = setup([
    ["bash", "-l"],
    ["env", "PS1=$ ", "zsh", "--login"],
    ["sh", "-c", "omo --continue"],
    ["bash", "deploy.sh"],
    ["bash", "-l", "deploy.sh"],
    ["bash", "-lc", "./deploy.sh"],
    ["bash", "-l", "-c", "./deploy.sh"],
    ["fish", "-c./deploy.sh"],
    ["fish", "--command=./deploy.sh"],
    ["sh", "-c", "bash deploy.sh"],
    ["sh", "-c", "omo && ./deploy.sh"],
  ]);
  const rows = await sessions.list();
  expect(rows.filter((row) => row.rerun).map((row) => row.command.join(" "))).toEqual([
    "bash -l",
    "env PS1=$  zsh --login",
    "sh -c omo --continue",
  ]);
  expect(rows).toHaveLength(11);
});

test("restore re-runs a shell in its old pane and only types any other command; undo puts the pane back", async () => {
  const { core, deps, sessions } = setup();
  const [shell, dev] = await sessions.restore(["t4", "t6"]);
  expect(shell).toMatchObject({ stopped: "t4", placed: true, typed: null });
  expect(dev).toMatchObject({ stopped: "t6", placed: false, typed: "env PORT=3000 bun run dev" });
  expect(runs(core)).toEqual([
    { argv: ["bash"], cwd: "/srv/api", outlive_parent: true, caller: "t9" },
    { cwd: "/srv/api", outlive_parent: true, caller: "t9" },
  ]);
  expect(JSON.stringify(core.value())).toContain(`"terminal":"${shell?.address ?? ""}"`);
  await workspaceApi(deps, join(scratchDir(), "none.json")).undo();
  expect(JSON.stringify(core.value())).toContain('"terminal":"t4"');
  expect(JSON.stringify(core.value())).not.toContain(`"terminal":"${shell?.address ?? ""}"`);
});

test("a dry run starts nothing and writes nothing", async () => {
  const { core, sessions } = setup();
  const [planned] = await sessions.restore(["t4"], { dryRun: true });
  expect(planned).toMatchObject({ address: null, placed: true });
  expect(runs(core)).toEqual([]);
  expect(core.calls().map((call) => call.method)).not.toContain("doc.set");
});

test("dismiss removes the records; peek reads the last lines; a terminal no restart stopped is refused", async () => {
  const { removed, sessions } = setup();
  expect(await sessions.dismiss(["t4", "t6"])).toEqual({ dismissed: ["t4", "t6"] });
  expect(removed).toEqual(["t4", "t6"]);
  expect(await sessions.peek("t6")).toEqual({ address: "t6", text: "last lines of t6" });
  await expect(sessions.restore(["t7"])).rejects.toMatchObject({ code: "missing" });
  await expect(sessions.dismiss(["t7"])).rejects.toMatchObject({ code: "missing" });
});
