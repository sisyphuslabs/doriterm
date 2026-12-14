import { describe, expect, test } from "bun:test";
import { rawOf } from "../src/json.ts";
import { CapabilityUnavailableError, direct } from "../src/bunshin/errors.ts";
import { handleAddress } from "../src/bunshin/machine-terminals.ts";
import { boxWith, caught, FakeOpError, invokes } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const LIFECYCLE = "terminal-lifecycle:v1";

const frame = (output: string, lastSeq: number) => ({
  handleId: "t9",
  output,
  state: "running",
  lifecycle: { state: "running", stdinOpen: true, outputClosed: false },
  lastSeq,
  truncated: false,
  omittedBytes: 0,
  totalBytes: lastSeq,
});

const RECORDER = {
  exec_command: () => frame("READY", 5),
  write_stdin: () => ({ ...frame("", 5), stdinEffect: { acceptedBytes: 2, observed: true } }),
  wait_for_command: (args: unknown) => frame("ab", Number(rawOf(args)["last_seq"] ?? 0) + 2),
};

describe("a machine whose executor runs records its terminals there", () => {
  test("spawn starts a recording on the executor and the handle's calls follow it", async () => {
    const { endpoint, box } = await boxWith(RECORDER);

    const handle = await box.spawn("cat", { cwd: "/srv/work" });
    const wrote = await handle.write("ab", { expectActivityMs: 1000 });
    const sent = invokes(endpoint.requests).map((request) => [request.op, request.args]);

    expect(box.protocolFeatures).toContain(LIFECYCLE);
    expect(handle.handleId).toBe("box/t9");
    expect(wrote.stdinEffect).toEqual({ acceptedBytes: 2, observed: true });
    expect(sent[0]).toEqual([
      "exec_command",
      { cmd: "cat", lifecycleVersion: 1, workdir: "/srv/work", yield_ms: 250 },
    ]);
    expect(sent[1]?.[0]).toBe("write_stdin");
    expect(rawOf(sent[1]?.[1])).toMatchObject({ handle_id: "t9", data: "ab" });
  });

  test("the terminal tools go to the executor, which resumes from last_seq", async () => {
    const { endpoint, box } = await boxWith(RECORDER);

    const read = rawOf(await box.wait_for_command({ handle_id: "box/t9", last_seq: 5 }));
    const [asked] = invokes(endpoint.requests);

    expect(read).toMatchObject({ handleId: "box/t9", output: "ab", lastSeq: 7 });
    expect(rawOf(asked?.args)["handle_id"]).toBe("t9");
    expect(invokes(endpoint.requests).map((request) => request.op)).toEqual(["wait_for_command"]);
  });

  test("a recorder's failure keeps its code and the frame it carried", async () => {
    const timedOut = frame("", 5);
    const { box } = await boxWith({
      write_stdin: () => {
        throw new FakeOpError({
          code: "invocation_failed",
          name: "TerminalInvokeError",
          message: "no activity",
          data: { code: "stdin_activity_timeout", result: timedOut },
        });
      },
    });

    const error = await caught(box.write_stdin({ handle_id: "t9", data: "x" }));

    // The session error names the call; its cause is the machine's own, as bunshin's is.
    expect(error instanceof Error ? error.cause : undefined).toMatchObject({
      name: "TerminalInvokeError",
      code: "stdin_activity_timeout",
      result: timedOut,
    });
  });

  test("a machine found without Bun spawns on the caller side and advertises no lifecycle", async () => {
    const noBun = direct(new CapabilityUnavailableError("executor", "box has no Bun"));
    const core = localCore(
      [{ name: "box" }],
      {},
      { executor: "off", transport: () => () => Promise.reject(noBun) },
    );
    const box = await core.bunshin.machines.get("box");

    const handle = await box.spawn("printf done");
    const exit = await handle.wait();

    expect(box.protocolFeatures).not.toContain(LIFECYCLE);
    expect(exit.exitCode).toBe(0);
  });
});

describe("a handle's address", () => {
  const remote = handleAddress("box");

  test("leaves the executor as <machine>/<id>, as a caller-side handle is named", () => {
    expect(remote.fromWire({ handleId: "t9", output: "" })).toEqual({
      handleId: "box/t9",
      output: "",
    });
    expect(remote.fromWire({ handleId: "box/t9" })).toEqual({ handleId: "box/t9" });
  });

  test("reaches the executor bare, and another machine's id is left as given", () => {
    expect(remote.toWire({ handle_id: "box/t9", data: "x" })).toEqual({
      handle_id: "t9",
      data: "x",
    });
    expect(remote.toWire({ handle_id: "other/t9" })).toEqual({ handle_id: "other/t9" });
  });

  test("is the bare id on the machine the client runs on", () => {
    const local = handleAddress(undefined);
    expect([local.toWire({ handle_id: "t9" }), local.fromWire({ handleId: "t9" })]).toEqual([
      { handle_id: "t9" },
      { handleId: "t9" },
    ]);
  });
});
