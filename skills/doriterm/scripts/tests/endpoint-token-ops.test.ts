import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { servedOps, type ServedOp } from "../src/bunshin/catalog.ts";
import { invokeCall, isCapability, type TerminalCalls } from "../src/bunshin/invoke.ts";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { hcClient } from "../src/hc/client.ts";
import { toBase64 } from "../src/json.ts";
import { invokeRequest, line, MACHINE, rig, table } from "./support/endpoint-rig.ts";
import { localCore } from "./support/local-core.ts";

const X = toBase64(new TextEncoder().encode("x"));

/** The arguments with which each op acts on a path; null for an op that names none. */
const OPS: Readonly<Record<ServedOp, ((path: string) => unknown) | null>> = {
  "fs.read": (path) => ({ path }),
  "fs.write": (path) => ({ path, bytes: X, create_parent_dirs: true }),
  "fs.edit": (path) => ({ path, edits: [{ oldText: "a", newText: "b" }] }),
  "fs.stat": (path) => ({ path }),
  "fs.list": (path) => ({ path }),
  "fs.grep": (path) => ({ path, pattern: "." }),
  "fs.glob": (path) => ({ pattern: `${path}/*` }),
  shell: (cwd) => ({ cwd, command: "true" }),
  "exec.command": (cwd) => ({ cwd, command: "true" }),
  exec_command: (workdir) => ({ workdir, cmd: "true" }),
  echo: null,
  write_stdin: null,
  wait_for_command: null,
  kill_terminal: null,
  "process.info": null,
  "mesh.message": null,
  "agent.restart": null,
  "doctor.report": null,
};

const none = () => Promise.resolve({});
const TERMINALS: TerminalCalls = {
  exec_command: none,
  write_stdin: none,
  wait_for_command: none,
  kill_terminal: none,
};

/** An executor whose own folder is the token's; its core runs commands in another one. */
const served = async (allowedOps: readonly string[]) => {
  const core = localCore([{ name: "box" }]);
  const remote = { hc: hcClient(core.rpc), on: undefined, alias: "box" };
  const [folder, outside] = [join(core.root, "folder"), join(core.root, "outside")];
  const ran: unknown[] = [];
  const { dispatch } = rig(
    table(
      Object.fromEntries(
        servedOps(true)
          .filter(isCapability)
          .map((op) => [
            op,
            (args) => {
              ran.push(args);
              return invokeCall(remote, op, args, TERMINALS, Date.now);
            },
          ]),
      ),
    ),
    undefined,
    () => folder,
  );
  mkdirSync(join(folder, "sub"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(folder, "sub", "file"), "a");
  writeFileSync(join(outside, "file"), "a FAR");
  symlinkSync(outside, join(folder, "to-folder"));
  symlinkSync(join(outside, "file"), join(folder, "to-file"));
  symlinkSync(join(outside, "new"), join(folder, "to-new"));
  symlinkSync("../outside/new", join(folder, "to-new-relative"));
  const { reply: minted } = await dispatch(
    line({
      kind: "token.mint",
      wire: WIRE_VERSION,
      input: { machineId: MACHINE, pathJail: folder, ttlMs: 60_000, allowedOps },
    }),
  );
  if (!minted.ok || minted.kind !== "token.mint") throw new Error(JSON.stringify(minted));
  const { token: capabilityToken } = minted;
  const call = async (op: string, args: unknown) =>
    (await dispatch(line(invokeRequest({ op, args, capabilityToken, waitMs: 5000 })))).reply;
  const refused = async (op: string, args: unknown): Promise<boolean> => {
    const reply = await call(op, args);
    return !reply.ok && reply.error.code === "capability_denied";
  };
  return { folder, outside, home: core.home("box"), ran, call, refused };
};

const acting = Object.entries(OPS).flatMap(([op, args]) => (args === null ? [] : [{ op, args }]));

test.each(acting)("$op acts inside the token's folder and nowhere else", async ({ op, args }) => {
  const { folder, outside, refused } = await served([op]);
  const outsideNames = [
    outside,
    join(outside, "file"),
    join(outside, "new"),
    `${folder}/../outside`,
    `${folder}/../outside/new`,
    join(folder, "to-folder"),
    join(folder, "to-folder", "new"),
    join(folder, "to-file"),
    join(folder, "to-new"),
    join(folder, "to-new-relative"),
    `${folder}x`,
  ];

  const told = await Promise.all(
    outsideNames.map(async (path) => [path, await refused(op, args(path))]),
  );

  expect(told).toEqual(outsideNames.map((path) => [path, true]));
  expect(await refused(op, args(join(folder, "sub")))).toBe(false);
  expect(readdirSync(outside)).toEqual(["file"]);
});

test.each(acting)("$op runs with the very path its limit judged", async ({ op, args }) => {
  const { folder, ran, refused } = await served([op]);

  expect(await refused(op, args("sub"))).toBe(false);
  expect(await refused(op, args("../outside"))).toBe(true);
  expect(ran).toEqual([args(join(folder, "sub"))]);
});

test("a relative name is one in the executor's folder, not in the core's", async () => {
  const { folder, home, call } = await served(["fs.write"]);

  await call("fs.write", { path: "made", bytes: X });

  expect(readdirSync(folder)).toContain("made");
  expect(readdirSync(home)).not.toContain("made");
});

test.each([
  ["shell", "cwd"],
  ["exec.command", "cwd"],
  ["exec_command", "workdir"],
])("%s without a usable folder runs in the executor's own", async (op, key) => {
  const { folder, ran, refused } = await served([op]);
  const command = { command: "true", cmd: "true" };

  expect(await refused(op, command)).toBe(false);
  expect(await refused(op, { ...command, [key]: 7 })).toBe(false);
  expect(ran).toEqual([
    { ...command, [key]: folder },
    { ...command, [key]: folder },
  ]);
});

test("a search of the token's folder does not go through the links in it", async () => {
  const { folder, call } = await served(["fs.grep", "fs.glob"]);

  const grepped = await call("fs.grep", { path: folder, pattern: "a" });
  const globbed = await call("fs.glob", { pattern: `${folder}/**` });

  expect(JSON.stringify(grepped)).toContain("sub/file");
  expect(JSON.stringify(grepped)).not.toContain("FAR");
  expect(JSON.stringify(globbed)).toContain("sub/file");
  expect(JSON.stringify(globbed)).not.toContain("to-folder/file");
});

test("every served op is in the table above", () => {
  expect(Object.keys(OPS).toSorted()).toEqual([...servedOps(true)].toSorted());
});
