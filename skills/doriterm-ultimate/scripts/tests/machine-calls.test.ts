import { describe, expect, test } from "bun:test";
import { hasCode, isKind } from "../src/errors.ts";
import { toBase64, type Raw } from "../src/json.ts";
import { machineFor, type Machine } from "../src/machine.ts";
import { fakeCore, type FakeCore } from "./support/fake-core.ts";

const core = (lines: readonly string[] = []): FakeCore =>
  fakeCore({
    exec: () => ({ code: 0, stdout: "", stderr: "", ms: 1 }),
    answers: {
      "file.read": (params) => {
        const offset = typeof params["offset"] === "number" ? params["offset"] : 1;
        // Like hc at its reply cap: at most two lines per reply.
        const given = lines.slice(offset - 1, offset + 1);
        return {
          text: given.join(""),
          first: offset,
          last: offset + given.length - 1,
          lines: lines.length,
        };
      },
      "file.write": (params) => ({ path: params["path"], bytes: 2 }),
      "file.edit": (params) => ({ path: params["path"], bytes: 9 }),
      "terminal.run": () => ({ address: "build/t5", state: "live" }),
    },
  });

const sent = (fake: FakeCore, method: string): readonly Raw[] =>
  fake.calls().flatMap((call) => (call.method === method ? [call.params] : []));

const CALLS: readonly {
  readonly call: string;
  readonly method: string;
  readonly run: (machine: Machine) => Promise<unknown>;
  readonly bare: Raw;
  readonly full: Raw;
  readonly runFull: (machine: Machine) => Promise<unknown>;
}[] = [
  {
    call: "exec of a script",
    method: "machine.exec",
    run: (m) => m.exec("uptime"),
    bare: { line: "uptime" },
    runFull: (m) =>
      m.exec("uptime", { cwd: "/srv", env: { A: "1" }, stdin: "hi", timeoutSeconds: 5 }),
    full: { line: "uptime", cwd: "/srv", env: { A: "1" }, input: toBase64("hi"), timeout: 5 },
  },
  {
    call: "exec of an argv",
    method: "machine.exec",
    run: (m) => m.exec(["ls", "-la"]),
    bare: { argv: ["ls", "-la"] },
    runFull: (m) => m.exec(["ls"], { cwd: "/srv", timeoutSeconds: 2 }),
    full: { argv: ["ls"], cwd: "/srv", timeout: 2 },
  },
  {
    call: "files.read",
    method: "file.read",
    run: (m) => m.files.read("/etc/hosts"),
    bare: { path: "/etc/hosts", offset: 1 },
    runFull: (m) => m.files.read("/etc/hosts", { startLine: 3, endLine: 6 }),
    full: { path: "/etc/hosts", offset: 3, limit: 4 },
  },
  {
    call: "files.write",
    method: "file.write",
    run: (m) => m.files.write("/srv/x", "hi"),
    bare: { path: "/srv/x", data: toBase64("hi") },
    runFull: (m) => m.files.write("/srv/x", new Uint8Array([1, 2])),
    full: { path: "/srv/x", data: toBase64(new Uint8Array([1, 2])) },
  },
  {
    call: "files.edit",
    method: "file.edit",
    run: (m) => m.files.edit("/srv/x", { oldText: "a", newText: "b" }),
    bare: { path: "/srv/x", edits: [{ old: "a", new: "b" }] },
    runFull: (m) =>
      m.files.edit("/srv/x", [
        { oldText: "a", newText: "b" },
        { oldText: "c", newText: "d" },
      ]),
    full: {
      path: "/srv/x",
      edits: [
        { old: "a", new: "b" },
        { old: "c", new: "d" },
      ],
    },
  },
  {
    call: "spawn",
    method: "terminal.run",
    run: (m) => m.spawn("make"),
    bare: { line: "make", outlive_parent: true },
    runFull: (m) => m.spawn(["make", "-j"], { name: "build", cwd: "/srv", keep: true }),
    full: { argv: ["make", "-j"], name: "build", cwd: "/srv", keep: true, outlive_parent: true },
  },
];

describe("machine calls map their options to hc parameters", () => {
  test.each(CALLS)(
    "$call on this machine sends no machine and no left-out option",
    async (each) => {
      const fake = core();

      await each.run(machineFor(fake.rpc, "local"));

      expect(sent(fake, each.method)).toEqual([each.bare]);
    },
  );

  test.each(CALLS)("$call on another machine names it and sends every option", async (each) => {
    const fake = core();

    await each.runFull(machineFor(fake.rpc, "build"));

    expect(sent(fake, each.method)).toEqual([{ ...each.full, on: "build" }]);
  });
});

describe("reading a whole file", () => {
  test("a file larger than one reply is read on to its last line", async () => {
    const lines = ["a\n", "b\n", "c\n", "d\n", "e\n"];

    const text = await machineFor(core(lines).rpc, "build").files.read("/big");

    expect(text).toBe("a\nb\nc\nd\ne\n");
  });

  test("an empty file reads as empty", async () => {
    expect(await machineFor(core([]).rpc, "build").files.read("/empty")).toBe("");
  });

  test("a reply that gives no further line is too_large, never a cut text", async () => {
    const fake = fakeCore({
      answers: { "file.read": () => ({ text: "", first: 1, last: 0, lines: 3 }) },
    });

    const outcome = await machineFor(fake.rpc, "build")
      .files.read("/huge-line")
      .then(
        (text) => text,
        (error: unknown) => (isKind(error, "too_large") ? "too_large" : String(error)),
      );

    expect(outcome).toBe("too_large");
  });
});

describe("a file that changes while it is read in parts", () => {
  const scripted = (replies: readonly Raw[]) => {
    const queue = [...replies];
    return fakeCore({ answers: { "file.read": () => queue.shift() ?? {} } });
  };
  const kindOf = (work: Promise<string>): Promise<string> =>
    work.then(
      (text) => text,
      (error: unknown) => (hasCode(error, "file_changed") ? "file_changed" : String(error)),
    );
  const REWRITTEN = [
    { text: "a1\na2\n", first: 1, last: 2, lines: 4 },
    { text: "B3\n", first: 3, last: 3, lines: 3 },
  ];
  const SHRUNK = [
    { text: "a1\na2\n", first: 1, last: 2, lines: 5 },
    { text: "", first: 3, last: 2, lines: 1 },
  ];

  test.each([
    ["rewritten", REWRITTEN],
    ["shrunk", SHRUNK],
  ])("a file %s between replies is read again from the start", async (_, changing) => {
    const fake = scripted([...changing, { text: "B1\nB2\nB3\n", first: 1, last: 3, lines: 3 }]);

    expect(await machineFor(fake.rpc, "build").files.read("/f")).toBe("B1\nB2\nB3\n");
  });

  test.each([
    ["rewritten", REWRITTEN],
    ["shrunk", SHRUNK],
  ])(
    "a file %s again on the second read is file_changed, never a stitched text",
    async (_, changing) => {
      const fake = scripted([...changing, ...changing]);

      expect(await kindOf(machineFor(fake.rpc, "build").files.read("/f"))).toBe("file_changed");
    },
  );
});
