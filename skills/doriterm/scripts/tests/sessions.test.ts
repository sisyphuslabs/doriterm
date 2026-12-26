import { expect, test } from "bun:test";
import { join } from "node:path";
import { coreError } from "../src/errors.ts";
import type { Raw } from "../src/json.ts";
import { sessionsApi } from "../src/sessions.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { machineRow, terminalRow } from "./support/hc-shapes.ts";
import { scratchDir } from "./support/scratch.ts";
import { stoppedRows } from "./support/stopped-rows.ts";

const stopped = (address: string, argv: readonly string[], reason: string): Raw =>
  terminalRow(address, { argv, cwd: "/srv/api", state: "finished", reason, finished_ms: 5 });

const setup = (commands?: readonly (readonly string[])[]) => {
  const removed: unknown[] = [];
  // hc lists the terminals restore starts beside the stopped ones.
  const started = (): readonly Raw[] => core.addresses().map((address) => terminalRow(address));
  const core: ReturnType<typeof fakeCore> = fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-api", "api", "t4")])],
    answers: {
      ...stoppedRows(
        () =>
          commands?.map((argv, at) => stopped(`t${at}`, argv, "server_stop")) ?? [
            stopped("t4", ["bash"], "stopped_by_restart"),
            stopped("t6", ["env", "PORT=3000", "bun", "run", "dev"], "server_stop"),
            stopped("t7", ["make"], "exited"),
            ...started(),
          ],
      ),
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
      protected: false,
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
      protected: false,
    },
  ]);
});

// The first five as in the app's own test (apps/web/src/sessions/command-label.test.ts).
const NAMES: readonly (readonly [string, readonly string[]])[] = [
  ["sh", ["env", "PS1=$ ", "sh"]],
  ["terraform", ["/bin/sh", "-c", "terraform plan -out x"]],
  ["printf", ["sh", "-c", "printf '\u001b]7501;msg=abc\u0007'; tail -f log"]],
  ["bun", ["/usr/bin/env", "-i", "TERM=x", "bun", "run", "deploy"]],
  ["omo", ["omo"]],
  ["omo", ["sh", "-c", "\u001b]0;window title\u0007omo run"]],
  ["api", ["\u001b[31mapi\u001b[0m\n"]],
  ["a", ["/bin/a\u001b]0;never ended"]],
  ["env", ["/usr/bin/env", "-i"]],
  // The app cuts a name at 48 characters for its column; a script gets all of it.
  ["x".repeat(60), ["x".repeat(60)]],
];

test("a session has the name the app gives it, whole and without control sequences", async () => {
  const { sessions } = setup(NAMES.map(([, argv]) => argv));

  const names = (await sessions.list()).map((row) => row.name);

  expect(names).toEqual(NAMES.map(([name]) => name));
});

test("a name or title a terminal was given is cleaned like a program's", async () => {
  const row = (address: string, more: Raw): Raw =>
    terminalRow(address, { state: "finished", reason: "server_stop", ...more });
  const core = fakeCore({
    answers: stoppedRows(() => [
      row("t1", { name: "\u001b[31mapi\u001b[0m", title: "other" }),
      row("t2", { title: "\u001b]0;x\u0007logs" }),
    ]),
  });

  const rows = await sessionsApi(depsFor(core), "t9").list();

  expect(rows.map(({ name }) => name)).toEqual(["api", "logs"]);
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
    ["xonsh"],
    ["elvish"],
    ["ion"],
    ["C:\\Windows\\System32\\cmd.exe"],
    ["powershell.exe", "-NoLogo"],
    ["pwsh.exe", "-File", "deploy.ps1"],
    ["cmd.exe", "/c", "deploy.bat"],
  ]);
  const rows = await sessions.list();
  expect(rows.filter((row) => row.rerun).map((row) => row.command.join(" "))).toEqual([
    "bash -l",
    "env PS1=$  zsh --login",
    "sh -c omo --continue",
    "xonsh",
    "elvish",
    "ion",
    "C:\\Windows\\System32\\cmd.exe",
    "powershell.exe -NoLogo",
  ]);
  expect(rows).toHaveLength(18);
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

test("restore answers for every address: a refused start, a refused placement and the rest beside them", async () => {
  const rows = ["t4", "t5", "t6"].map((address) =>
    terminalRow(address, {
      argv: ["omo"],
      cwd: `/srv/${address}`,
      state: "finished",
      reason: "server_stop",
    }),
  );
  const core = fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-api", "api", "t4"), tab("tb-web", "web", "t6")])],
    answers: {
      ...stoppedRows(() => rows),
      "terminal.run": (params) => {
        if (params["cwd"] === "/srv/t5") throw coreError("spawn_failed", "no such folder");
        return terminalRow(params["cwd"] === "/srv/t4" ? "t10" : "t11");
      },
      "doc.set": () => {
        throw coreError("unavailable", "the document is away");
      },
    },
  });
  const sessions = sessionsApi(depsFor(core), undefined);
  expect(await sessions.restore(["t4", "t5", "t6"])).toMatchObject([
    { stopped: "t4", address: "t10", placed: false, error: { code: "unavailable" } },
    { stopped: "t5", address: null, placed: false, error: { code: "spawn_failed" } },
    { stopped: "t6", address: "t11", placed: false, error: { code: "unavailable" } },
  ]);
  expect(runs(core).map((params) => params["cwd"])).toEqual(["/srv/t4", "/srv/t5", "/srv/t6"]);
});

test("a pane this window borrows from the terminal's machine is listed and gets the restored terminal", async () => {
  const borrowed = (machine: string, terminal: string): Raw => ({
    mod: "doriterm.terminal",
    props: { machine, terminal },
  });
  const root = (content: Raw): Raw => ({
    id: "tb-api",
    type: "row",
    children: [{ id: "p-api", type: "block", content }],
  });
  const row = terminalRow("build/t4", {
    argv: ["bash"],
    cwd: "/srv",
    state: "finished",
    reason: "server_stop",
  });
  const core = fakeCore({
    // This machine's own t4 and another machine's are other terminals: their panes stay.
    spaces: [
      space("sp-home", "Home", [
        tab("tb-own", "own", "t4"),
        { id: "tb-far", name: "far", root: root(borrowed("core-far", "t4")) },
        { id: "tb-api", name: "api", root: root(borrowed("core-build", "t4")) },
      ]),
    ],
    remoteSpaces: { build: [] },
    answers: {
      ...stoppedRows(() => [row], [machineRow("build")]),
      "terminal.run": () => terminalRow("build/t9"),
    },
  });
  const sessions = sessionsApi(depsFor(core), undefined);
  expect(await sessions.list()).toMatchObject([{ pane: "local/tb-api/p-api" }]);
  expect(await sessions.restore(["build/t4"])).toMatchObject([
    { address: "build/t9", placed: true },
  ]);
  expect(core.value()).toMatchObject({
    spaces: [
      {
        tabs: [
          tab("tb-own", "own", "t4"),
          { id: "tb-far", root: root(borrowed("core-far", "t4")) },
          { id: "tb-api", root: root(borrowed("core-build", "t9")) },
        ],
      },
    ],
  });
});

test("a dry run starts nothing and writes nothing", async () => {
  const { core, sessions } = setup();
  const [planned] = await sessions.restore(["t4"], { dryRun: true });
  expect(planned).toMatchObject({ address: null, placed: true });
  expect(runs(core)).toEqual([]);
  expect(core.calls().map((call) => call.method)).not.toContain("doc.set");
});

test("an option a call does not take is refused before anything starts or goes; so is an unknown machine", async () => {
  const { core, removed, sessions } = setup();
  const unknown = { kind: "usage", code: "unknown_option" };
  // As a caller without types passes them.
  const call = (name: "list" | "restore" | "dismiss" | "peek", ...given: readonly unknown[]) =>
    Reflect.apply(sessions[name], sessions, given);
  await expect(call("restore", ["t4"], { dry_run: true })).rejects.toMatchObject(unknown);
  await expect(call("dismiss", ["t4"], { dryRun: true })).rejects.toMatchObject(unknown);
  await expect(call("peek", "t4", { line: 5 })).rejects.toMatchObject(unknown);
  await expect(call("list", { machine: "build" })).rejects.toMatchObject(unknown);
  expect([runs(core), removed]).toEqual([[], []]);
  await expect(sessions.list({ on: "nope" })).rejects.toMatchObject({ code: "machine_unknown" });
});

test("dismiss removes the records; peek reads the last lines; a terminal no restart stopped is refused", async () => {
  const { removed, sessions } = setup();
  expect(await sessions.dismiss(["t4", "t6"])).toEqual({ dismissed: ["t4", "t6"] });
  expect(removed).toEqual(["t4", "t6"]);
  expect(await sessions.peek("t6")).toEqual({ address: "t6", text: "last lines of t6" });
  await expect(sessions.restore(["t7"])).rejects.toMatchObject({ code: "missing" });
  await expect(sessions.dismiss(["t7"])).rejects.toMatchObject({ code: "missing" });
});
