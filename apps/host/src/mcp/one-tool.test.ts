import { MCP_EXCLUDED_METHODS, MCP_TOOLS } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliEnv } from "./hc-cli.ts";
import { FILE_TOOLS } from "./file-tools.ts";
import { HOST_TOOLS, MESH_TOOLS } from "./mesh-tools.ts";
import { type Plan, type PlanContext, planCall, typesInto } from "./one-tool.ts";

const CONTEXT = { stateDirs: ["/home/me/.local/state/doriface-host"], home: "/home/me", cwd: "/home/me/project" };
const plan = (args: readonly string[]): Plan => planCall(args, CONTEXT);
const scope = (args: readonly string[]): unknown => Reflect.get(plan(args), "scope");
const kind = (args: readonly string[]): string => {
  const planned = plan(args);
  if (planned.kind === "mesh" || planned.kind === "file") return `${planned.kind}:${planned.tool.name}`;
  if (planned.kind === "rpc") return `rpc:${planned.method}`;
  return planned.kind;
};

/** Every tool the session listed before #2789, and the one-tool command that reaches the same behaviour now. */
const FORMER: Readonly<Record<string, readonly string[]>> = {
  server_status: ["server", "status"],
  terminal_run: ["run", "--bg", "claude"],
  templates_list: ["templates"],
  terminal_list: ["ls"],
  terminal_get: ["get", "t1"],
  terminal_kill: ["kill", "t1"],
  terminal_rm: ["rm", "t1"],
  terminal_keep: ["keep", "t1"],
  terminal_label: ["label", "t1", "k=v"],
  terminal_read: ["read", "t1"],
  terminal_send: ["send", "t1", "hi"],
  terminal_wait: ["wait", "t1"],
  terminal_keys: ["keys", "t1", "enter"],
  terminal_interrupt: ["interrupt", "t1"],
  terminal_put: ["put", "t1", "notes.txt"],
  machine_exec: ["exec", "uname -a"],
  file_read: ["file", "read", "/etc/hostname"],
  file_write: ["file", "write", "/tmp/x"],
  file_edit: ["file", "edit", "/tmp/x", "--old", "a", "--new", "b"],
  doc_get: ["doc", "get", "layout"],
  doc_set: ["doc", "set", "layout", "{}"],
  machine_add: ["machine", "add", "box", "--name", "box"],
  machine_list: ["machine", "ls"],
  machine_connect: ["machine", "connect", "box"],
  machine_rename: ["machine", "rename", "a", "b"],
  file_list: ["file", "list", "/tmp"],
  file_stat: ["file", "stat", "/tmp"],
  file_glob: ["file", "glob", "/tmp", "*.ts"],
  file_grep: ["file", "grep", "/tmp", "needle"],
  file_read_bytes: ["file", "bytes", "/tmp/a.bin", "--length", "10"],
  host_status: ["host", "status"],
  mesh_status: ["mesh", "status"],
  mesh_invite: ["mesh", "invite", "device"],
  mesh_join_answer: ["mesh", "join", "n1", "approve", "123456"],
  mesh_revoke: ["mesh", "revoke", "laptop", "--yes", "--expect", "h1"],
  mesh_rename: ["mesh", "rename", "laptop", "studio"],
  mesh_leave: ["mesh", "leave"],
  mesh_device_revoke: ["devices", "revoke", "d1"],
};

test("every tool listed before the change is reachable through the one tool", () => {
  const former = [...MCP_TOOLS, ...FILE_TOOLS, ...HOST_TOOLS, ...MESH_TOOLS].map((tool) => tool.name);
  expect(former.filter((name) => FORMER[name] === undefined)).toEqual([]);
  for (const [name, args] of Object.entries(FORMER)) {
    expect([name, plan(args).kind === "refused" ? plan(args) : "ok"]).toEqual([name, "ok"]);
  }
  expect(kind(FORMER["mesh_revoke"] ?? [])).toBe("mesh:mesh_revoke");
  expect(kind(FORMER["file_read_bytes"] ?? [])).toBe("file:file_read_bytes");
  expect(kind(FORMER["doc_set"] ?? [])).toBe("rpc:doc.set");
  expect(kind(FORMER["terminal_send"] ?? [])).toBe("hc");
});

test("what an MCP session must never do is refused, the methods left out by ruling included", () => {
  const refused = [
    [],
    ["attach"],
    ["connect"],
    ["events"],
    ["update"],
    ["server", "stop"],
    ["server", "restart"],
    ["machine", "rm", "x"],
    ["machine", "login", "x"],
    ["nonsense"],
  ];
  for (const args of refused) expect([args, plan(args).kind]).toEqual([args, "refused"]);
  expect(MCP_EXCLUDED_METHODS).toEqual(expect.arrayContaining(["server.stop", "server.restart", "machine.rm"]));
});

test("each verb needs its scope: looking is read, a file's content is files, changing is act, the mesh is mesh", () => {
  expect(["ls", "read", "wait", "templates"].map((verb) => scope([verb, "t1"]))).toEqual([
    "read",
    "read",
    "read",
    "read",
  ]);
  expect(
    [["host", "status"], ["mesh", "status"], ["devices", "list"], ["server", "status"], ["skill"]].map(scope),
  ).toEqual(["read", "read", "read", "read", "read"]);
  expect(
    [
      ["file", "read", "/tmp/a"],
      ["file", "list", "/tmp"],
      ["doc", "get", "layout"],
    ].map(scope),
  ).toEqual(["files", "files", "files"]);
  // The mesh's own documents hold its members and the digits of waiting joins.
  expect(
    [
      ["run", "ls"],
      ["exec", "ls"],
      ["send", "t1", "x"],
      ["file", "write", "/tmp/a"],
      ["doc", "set", "a", "b"],
    ].map(scope),
  ).toEqual(["act", "act", "act", "act", "act"]);
  expect(
    [
      ["mesh", "invite", "device"],
      ["devices", "revoke", "d1"],
      ["mesh", "leave"],
    ].map(scope),
  ).toEqual(["mesh", "mesh", "mesh"]);
});

test("no file verb reaches the host's private state: absolute, ~, relative and .. paths alike, put included", () => {
  const inside = [
    ["file", "read", "/home/me/.local/state/doriface-host/host-key.json"],
    ["file", "read", "~/.local/state/doriface-host/devices.json"],
    ["file", "read", "../.local/state/doriface-host/mesh.json"],
    ["file", "write", "/home/me/.local/state/doriface-host/../doriface-host/devices.json"],
    ["file", "bytes", "/home/me/.local/state/doriface-host"],
    ["file", "list", "/home/me/.local/state/doriface-host"],
    ["put", "t1", "/home/me/.local/state/doriface-host/x"],
  ];
  for (const args of inside)
    expect([args, plan(args)]).toEqual([args, { kind: "refused", message: "that path is the host's private state" }]);
  expect(plan(["file", "read", "/home/me/.local/state/other-app/x"]).kind).toBe("hc");
});

test("an hc command runs on the host's own session and never as the terminal the host itself runs in", () => {
  const env = cliEnv({
    hc: "hc",
    session: "main",
    env: { PATH: "/bin", HC_TERMINAL_ID: "t4", HC_SESSION: "other", HOME: "/home/me" },
  });
  expect(env).toEqual({ PATH: "/bin", HOME: "/home/me", HC_SESSION: "main" });
});

test("a symlink that leads into the host's state is refused too, so a link cannot launder the path", () => {
  const root = mkdtempSync(join(tmpdir(), "dh-state-guard-"));
  const state = join(root, "state");
  mkdirSync(state);
  writeFileSync(join(state, "host-key.json"), "{}");
  symlinkSync(state, join(root, "innocent"));
  const context = { stateDirs: [state], home: root, cwd: root };
  for (const path of [join(root, "innocent", "host-key.json"), join(root, "innocent"), "innocent/host-key.json"]) {
    expect([path, planCall(["file", "read", path], context)]).toEqual([
      path,
      { kind: "refused", message: "that path is the host's private state" },
    ]);
  }
});

test("no word of a file or put command reaches the host's state: after --, as a flag value, or as the last word", () => {
  const state = "/home/me/.local/state/doriface-host/host-key.json";
  for (const args of [
    ["file", "read", "--", state],
    ["file", "write", "--", state],
    ["file", "bytes", "/tmp/x", "--offset", state],
    ["put", "t1", "--", state],
  ]) {
    expect([args, plan(args)]).toEqual([args, { kind: "refused", message: "that path is the host's private state" }]);
  }
});

test("herdr-core's own state, where it saves every document, is as private, by a link and on another machine too", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-core-guard-")));
  const core = join(root, ".local", "state", "herdr-core");
  mkdirSync(join(core, "main"), { recursive: true });
  writeFileSync(join(core, "main", "docs.json"), "{}");
  mkdirSync(join(root, "work", "herdr-core"), { recursive: true });
  symlinkSync(core, join(root, "link"));
  symlinkSync(root, join(root, "work", "up"));
  mkdirSync(join(root, "links"));
  symlinkSync(root, join(root, "links", "herdr-core"));
  const context: PlanContext = { stateDirs: [], coreStateDir: core, home: root, cwd: root };
  const refused: Plan = { kind: "refused", message: "that path is the host's private state" };
  for (const args of [
    ["file", "read", "~/.local/state/herdr-core/main/docs.json"],
    ["file", "bytes", join(root, "link", "main", "docs.json")],
    ["file", "grep", core, "pair#"],
    ["file", "read", "~/.local/state/herdr-core/main/docs.json", "--on", "box"],
  ])
    expect([args, planCall(args, context)]).toEqual([args, refused]);
  const excluded = (...args: readonly string[]) =>
    Reflect.get(Object(Reflect.get(planCall(["file", "grep", ...args], context), "args")), "exclude") as unknown;
  // It starts where the path leads: the .. after a link goes up from the folder the link names.
  mkdirSync(join(root, ".local", "state", "beside"));
  symlinkSync(join(root, ".local", "state", "beside"), join(root, "work", "side"));
  const through = process.platform === "win32" ? [] : ["work/side/.."];
  for (const from of ["~", ".", root, "~/.local/state", "work/up", "links/herdr-core", ...through])
    expect(excluded(from, "x")).toEqual(["herdr-core"]);
  expect(excluded("~", "x", "--on", "box")).toEqual(["herdr-core"]);
  // The name after --on may be this machine's own.
  expect(excluded("links/herdr-core", "x", "--on", "box")).toEqual(["herdr-core"]);
  // A checkout of that name is searched as any other folder.
  expect([excluded("work", "x"), excluded("work/herdr-core", "x")]).toEqual([[], []]);
});

test("on another machine a path into a doriface-host state dir is refused by its name, ~ and relative forms too", () => {
  for (const path of [
    "~/.local/state/doriface-host/host-key.json",
    ".local/state/doriface-host-mesh/devices.json",
    "/home/x/.local/state/doriface-host",
  ]) {
    const args = ["file", "read", "--on", "studio", path];
    expect([args, plan(args).kind]).toEqual([args, "refused"]);
  }
  expect(plan(["file", "read", "--on", "studio", "~/notes.txt"]).kind).toBe("hc");
});

test("the state guard is not fooled by case or by unnormalized spelling, here or on another machine", () => {
  for (const args of [
    ["file", "read", "/home/me/.local/STATE/doriface-host/host-key.json"],
    ["file", "read", "/HOME/ME/.local/state/DORIFACE-HOST/devices.json"],
    ["file", "read", "--on", "studio", "/Users/x/.local/state/./doriface-host/host-key.json"],
    ["file", "read", "--on", "studio", "/Users/x/.local//state/doriface-host-mesh/devices.json"],
    ["file", "read", "--on", "studio", "~/.LOCAL/State/Doriface-Host/host-key.json"],
  ]) {
    expect([args, plan(args).kind]).toEqual([args, "refused"]);
  }
});

test("a long s or other compatibility spelling does not get past the name check", () => {
  for (const path of [
    "~/.local/\u017ftate/doriface-ho\u017ft/host-key.json",
    "/home/me/.local/\u017ftate/doriface-host/x",
  ]) {
    const args = ["file", "read", "--on", "studio", path];
    expect([args, plan(args).kind]).toEqual([args, "refused"]);
  }
});

test("a search from above a custom-named state dir excludes that dir by its name", () => {
  const custom = { stateDirs: ["/srv/hosts/studio-state"], home: "/home/me", cwd: "/" };
  expect(planCall(["file", "grep", "/srv/hosts", "needle"], custom)).toMatchObject({
    kind: "file",
    args: { path: "/srv/hosts", pattern: "needle", exclude: ["studio-state"] },
  });
});

/** The hc argv a command runs as, or none when it is not run by the hc CLI. */
const hcArgv = (args: readonly string[]): readonly string[] => {
  const planned = plan(args);
  return planned.kind === "hc" ? planned.argv : [];
};

test("run starts a terminal that outlives the agent's own, unless the args already say so (#2990)", () => {
  expect(hcArgv(["run", "--bg", "claude"])).toEqual(["run", "--no-notify", "--outlive-parent", "--bg", "claude"]);
  expect(hcArgv(["run", "--outlive-parent", "ls"])).toEqual(["run", "--no-notify", "--outlive-parent", "ls"]);
  expect(hcArgv(["run", "echo", "--outlive-parent"]).slice(0, 3)).toEqual(["run", "--no-notify", "--outlive-parent"]);
});

describe("the terminal a command types into", () => {
  test.each([
    [["send", "t3", "yes"], "t3"],
    [["send", "--force", "box/t3", "yes"], "box/t3"],
    [["send", "worker", "yes", "--force"], "worker"],
    [["send", "--if", "idle", "t3", "t4"], "t3"],
    [["send", "--if=idle", "--timeout", "5", "t3", "t4"], "t3"],
    [["send", "--timeout=5", "--wait", "t3", "t4", "--json"], "t3"],
    [["send", "--", "t3", "yes"], "t3"],
    [["send", "t3", "--", "--on"], "t3"],
    [["keys", "t3", "enter"], "t3"],
    [["keys", "t3", "-", "t4"], "t3"],
    [["keys", "--json", "t3", "up", "enter"], "t3"],
  ])("%j: the first word that is no option", (args, terminal) => {
    expect(typesInto(args)).toEqual({ terminal });
  });

  test.each([
    [["send", "--on", "box", "t7", "yes"]],
    [["send", "--on=box", "t7", "yes"]],
    [["send", "--machine", "box", "t7", "yes"]],
    [["send", "t7", "yes", "--on", "box"]],
    [["keys", "--session", "other", "t7", "enter"]],
    [["keys", "t7", "enter", "--parent=t9"]],
    [["send", "-f", "t7", "yes"]],
    [["send", "--forc", "t7", "yes"]],
    [["send", "--force=yes", "t7", "yes"]],
    [["send", "", "yes"]],
    [["send"]],
    [["keys", "--"]],
    [["keys", "--json"]],
  ])("%j is not plainly one terminal", (args) => {
    expect(typesInto(args)).toBe("unclear");
  });

  test.each([[["send", "--help"]], [["read", "t3"]], [["interrupt", "t3"]], [["run", "--bg", "claude"]]])(
    "%j types into none that is there",
    (args) => {
      expect(typesInto(args)).toBeUndefined();
    },
  );
});

test("a terminal started here types no notes into another, whatever the args say", () => {
  for (const args of [
    ["claude"],
    ["--bg", "--name", "x", "ls"],
    ["--no-parent", "ls"],
    ["reviewer", "--notify"],
    ["--notify", "ls"],
  ])
    expect(hcArgv(["run", ...args]).slice(0, 2)).toEqual(["run", "--no-notify"]);
  expect(hcArgv(["run", "--bg", "--parent", "t3", "ls"])).toEqual([
    "run",
    "--no-notify",
    "--outlive-parent",
    "--bg",
    "--parent",
    "t3",
    "ls",
  ]);
  expect(hcArgv(["run", "--parent=t3", "ls"])).toContain("--no-notify");
  // Where hc reads its own options it is there already; a word of the started program is none of them.
  expect(hcArgv(["run", "--no-notify", "--parent", "t3", "ls"])).toEqual([
    "run",
    "--outlive-parent",
    "--no-notify",
    "--parent",
    "t3",
    "ls",
  ]);
  expect(hcArgv(["run", "--parent", "t3", "echo", "--no-notify"]).slice(0, 2)).toEqual(["run", "--no-notify"]);
  expect(hcArgv(["run", "--parent", "t3", "--", "echo", "--no-notify"]).slice(0, 2)).toEqual(["run", "--no-notify"]);
  expect(hcArgv(["run", "--parent", "t3", "--", "--no-notify"]).slice(0, 2)).toEqual(["run", "--no-notify"]);
});

describe("send and keys", () => {
  test.each([
    [["exec", "hc keys t3 enter"]],
    [["exec", "hc", "send", "t3", "yes"]],
    [["exec", "--timeout", "5", "--", "herdr-core", "keys", "t3", "1"]],
    [["exec", "/home/me/.local/bin/hc keys t3 1"]],
    [["exec", "cd /w && HC_SOCKET=/x hc send t3 yes --force"]],
    [["exec", "sleep 1; timeout 5 hc --json keys t3 enter"]],
    [["exec", "sh", "-c", "if true; then hc keys t3 enter; fi"]],
    [["exec", "bash -lc 'hc keys t3 enter'"]],
    [["exec", "echo $(hc send t3 yes)"]],
    [["exec", "hc exec hc keys t3 enter"]],
    [["run", "--bg", "--name", "x", "hc", "keys", "t3", "enter"]],
    [["run", "--", "sh", "-c", "hc send t3 yes"]],
    [["exec", "C:\\bin\\hc.exe keys t3 enter"]],
  ])("%j: are commands of this tool", (args) => {
    expect(plan(args)).toEqual({ kind: "refused", message: expect.stringContaining("commands of this tool") });
  });

  test.each([
    [["exec", 'grep -rn "hc send" docs']],
    [["exec", 'git commit -m "docs: say when; hc keys t3 is used"']],
    [["exec", "git", "commit", "-m", "fix; hc send t3"]],
    [["exec", "echo hc send t3"]],
    [["exec", "hc ls"]],
    [["exec", "hc read t3 | tail -5"]],
    [["exec", "cat hc keys"]],
    [["exec", "hc-send t3"]],
    [["exec", "uname -a"]],
    [["run", "--bg", "claude", "explain hc send"]],
    [["run", "reviewer", "hc keys t3 enter; is this right?"]],
    [["run", "sh"]],
    [["exec"]],
  ])("%j: runs", (args) => {
    expect(plan(args)).toMatchObject({ kind: "hc", scope: "act" });
  });
});
