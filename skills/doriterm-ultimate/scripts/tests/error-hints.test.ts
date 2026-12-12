import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import {
  AmbiguousMachineLookupError,
  BunshinSessionError,
  CapabilityUnavailableError,
  CommandHandleLostError,
  CommandKilledError,
  ComposedToolInputError,
  DurableResultEnvelopeError,
  FanoutDuplicateTargetError,
  FanoutOptionsError,
  FanoutTimeoutError,
  HubTransportError,
  InvokeDeadlineError,
  LedgerMismatchError,
  MachineNotFoundError,
  ReadLimitError,
  StdinActivityTimeoutError,
  TaskContextRequiredError,
} from "../src/bunshin/errors.ts";
import { coreError } from "../src/errors.ts";
import { meshApi } from "../src/mesh.ts";
import { listedThreads } from "../src/omo-thread-sdk.ts";
import { replyError } from "../src/rpc.ts";
import { terminalHandle } from "../src/terminal-handle.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const hintOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof Error ? Reflect.get(error, "hint") : error),
  );

describe("every error names its next step in hint (#39)", () => {
  test("a missing path in files.list and files.delete says how to see what is there", async () => {
    const core = localCore();
    const box = await connect({ rpc: core.rpc }).machines.get("box");
    const gone = join(core.home("box"), "nope");

    expect(await hintOf(box.files.list(gone))).toContain("files.list");
    expect(await hintOf(box.files.delete(`${gone}.txt`))).toContain("files.list");
  });

  test("moving to a space that does not exist names the spaces call and create", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-api", "", "t1")])],
      terminals: [{ address: "t1", name: "api-fix" }],
    });
    const workspace = workspaceApi(depsFor(core), join(scratchDir(), "absent.json"));

    const hint = await hintOf(workspace.move(["t1"], "x-dori", { dryRun: true }));

    expect(hint).toContain("create: true");
    expect(hint).toContain("Home");
  });

  test("an unknown mesh member lists the members there are", async () => {
    const mesh = meshApi(
      () =>
        Promise.resolve({
          meshId: "m",
          self: "h0",
          members: [{ hostId: "h0", name: "mini" }],
          revoked: [],
          pending: [],
        }),
      () => "/absent",
    );

    expect(await hintOf(mesh.member("nope"))).toContain("mini");
  });

  test("removing a live terminal is wrong_state, sends nothing, and names the SDK call", async () => {
    const core = fakeCore({ terminals: [{ address: "t3", name: "worker" }] });

    const thrown = await terminalHandle(core.rpc, "t3")
      .remove()
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(thrown).toMatchObject({ kind: "wrong_state", hint: expect.stringContaining("kill()") });
    expect(core.calls().map((call) => call.method)).not.toContain("terminal.rm");
    expect(coreError("live", "hc terminal.rm: t3 is live").kind).toBe("wrong_state");
  });

  test("previewRevoke of an unknown member is not_found like member, and asks the host nothing more", async () => {
    const sent: string[] = [];
    const mesh = meshApi(
      (request) => {
        sent.push(String(request["op"]));
        return Promise.resolve({
          meshId: "m",
          self: "h0",
          members: [{ hostId: "h0", name: "mini" }],
          revoked: [],
          pending: [],
        });
      },
      () => "/absent",
    );

    const thrown = await mesh.previewRevoke("nope").then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(thrown).toMatchObject({ kind: "not_found", hint: expect.stringContaining("mini") });
    expect(sent).toEqual(["mesh-status"]);
  });

  test("find matching several machines names them and points at list and fanout", async () => {
    const { bunshin } = localCore([{ name: "box" }, { name: "two" }]);
    const [first] = await bunshin.machines.list();

    const hint = await hintOf(bunshin.machines.find({ os: first?.os ?? "" }));

    expect(hint).toEqual(expect.stringContaining("list().filter"));
    expect(hint).toEqual(expect.stringContaining("fanout"));
    expect(hint).toEqual(expect.stringContaining("two"));
  });

  test("on a machine without omo, an omo-only call says it needs omo, why, and to ask first", async () => {
    const core = localCore();

    const hint = String(await hintOf(listedThreads(core.rpc, undefined, "box")));

    expect(hint).toContain("this needs omo");
    expect(hint).toContain("thread list");
    expect(hint).toContain("references/omo.md");
  });

  test("a core error without a hint, or with only the schema pointer, gets one for its call", () => {
    const bare = replyError("file.read", {
      message: "offset 9 is past the end",
      data: { kind: "invalid_params", hint: "see `hc schema`" },
    });
    const kept = replyError("file.edit", {
      message: "no",
      data: { kind: "edit_failed", hint: "read the file again" },
    });

    expect(bare.hint).toContain("hc schema file.read");
    expect(kept.hint).toBe("read the file again");
    expect(coreError("not_found", "hc x: gone").hint).not.toBe("");
  });

  test("every named herdr-bunshin error has a hint", () => {
    const errors = [
      new MachineNotFoundError("ghost"),
      new AmbiguousMachineLookupError("{os:linux}", ["a", "b"]),
      new CapabilityUnavailableError("fs.read", "no executor"),
      new BunshinSessionError("read", "box", new Error("something else")),
      new CommandKilledError("h1"),
      new CommandHandleLostError("h1"),
      new ReadLimitError("/f", 10),
      new ComposedToolInputError("empty"),
      new StdinActivityTimeoutError({}, 1),
      new FanoutOptionsError("bad", "fix it"),
      new FanoutDuplicateTargetError("id", "a"),
      new FanoutTimeoutError("a", "id", "timeoutSeconds 1"),
      new TaskContextRequiredError(),
      new LedgerMismatchError({
        taskId: "t",
        stepName: "s",
        opSeq: 1,
        expectedOpId: "x",
        actualOpId: "y",
      }),
      new HubTransportError("machine_unavailable", "gone"),
      new InvokeDeadlineError("late"),
      new DurableResultEnvelopeError("bad"),
    ];

    expect(errors.filter((error) => !error.hint).map((error) => error.name)).toEqual([]);
  });
});
