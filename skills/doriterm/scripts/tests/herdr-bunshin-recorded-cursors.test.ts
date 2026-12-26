import { describe, expect, test } from "bun:test";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import { gapMarker } from "../src/bunshin/recorded-command-poll.ts";
import { FakeTerminalOps, LIFECYCLE, machineError } from "./support/fake-terminal-ops.ts";

const exited = (exitCode: number) =>
  ({ state: "exited", exitCode, stdinOpen: false, outputClosed: true }) as const;

describe("each consumer keeps its own cursor", () => {
  test("two consumers reading at different paces see the same bytes", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    const stream = handle.output()[Symbol.asyncIterator]();
    const first = await stream.next();
    const polled = fake.called("wait_for_command");
    const waited = handle.wait();
    await polled;
    fake.emit(id, "b");
    const second = await stream.next();
    fake.emit(id, "c");
    fake.end(id, exited(0));
    const third = await stream.next();
    const last = await stream.next();

    expect([first.value, second.value, third.value, last.done]).toEqual(["a", "b", "c", true]);
    expect((await waited).output).toBe("abc");
  });

  test("status() answers only what arrived since its own last read", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    fake.emit(id, "b");
    const one = await handle.status();
    fake.emit(id, "c");
    const two = await handle.status();
    fake.end(id, exited(0));
    const exit = await handle.wait();

    expect([one.output, one.lastSeq, two.output, two.lastSeq, exit.output]).toEqual([
      "ab",
      2,
      "c",
      3,
      "abc",
    ]);
  });

  test("status() answers what it had not read when another call saw the end", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    fake.emit(id, "b");
    fake.end(id, exited(0));
    const waited = await handle.wait({ until: ["exited"] });
    const one = await handle.status();
    const two = await handle.status();

    expect([waited.status.output, one.output, two.output]).toEqual(["ab", "ab", "ab"]);
  });

  test("two status() calls at once never hand out the same bytes", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    fake.emit(id, "b");
    const both = [handle.status(), handle.status()] as const;
    const one = await both[0];
    fake.emit(id, "c");
    const two = await both[1];

    expect([one.output, two.output]).toEqual(["ab", "c"]);
  });

  test("status() does not poll again after a final frame", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.end(id, exited(3));
    const one = await handle.status();
    const two = await handle.status();

    expect([one.state, one.exitCode, two.state, fake.count("wait_for_command")]).toEqual([
      "exited",
      3,
      "exited",
      1,
    ]);
  });
});

describe("omitted bytes", () => {
  test("are seeded from the first frame, with no marker for them", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, {
      output: "0123456789",
      headCap: 2,
      tailCap: 4,
    });
    fake.end(id, exited(0));
    const status = await handle.status();
    const until = await handle.wait({ until: ["exited"] });
    const exit = await handle.wait();

    expect([status.omittedBytes, status.output, until.status.omittedBytes]).toEqual([
      4,
      "016789",
      4,
    ]);
    expect(exit).toMatchObject({ output: "016789", omittedBytes: 4, truncated: true });
  });

  test("a gap resyncs at the retained offset and is marked where the hole is", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "ab", headCap: 2, tailCap: 4 });
    const polled = fake.called("wait_for_command");
    const waited = handle.wait();
    await polled;
    fake.emit(id, "cdefghij");
    fake.end(id, exited(0));
    const exit = await waited;

    expect(exit).toMatchObject({ output: `ab${gapMarker(4)}ghij`, omittedBytes: 4 });
    expect(gapMarker(4)).toBe("\n[bunshin: 4 bytes of output were not retained by the agent]\n");
    expect(fake.argsOf("wait_for_command")).toMatchObject({ last_seq: 6, yield_ms: 250 });
  });

  test("one consumer's gap is never billed to another", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { headCap: 0, tailCap: 4 });
    fake.emit(id, "ab");
    await handle.status();
    fake.emit(id, "cdefgh");
    const status = await handle.status();
    fake.end(id, exited(0));
    const exit = await handle.wait();

    expect([status.output, status.omittedBytes, exit.output, exit.omittedBytes]).toEqual([
      `${gapMarker(2)}efgh`,
      2,
      `${gapMarker(4)}efgh`,
      4,
    ]);
  });

  test("a firehose that outruns the tail shows the hole in output()", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { headCap: 0, tailCap: 4 });
    const polled = fake.called("wait_for_command");
    const chunks = Array.fromAsync(handle.output());
    await polled;
    fake.emit(id, "0123456789");
    fake.end(id, exited(0));

    expect(await chunks).toEqual([`${gapMarker(6)}6789`]);
  });
});

describe("the gap resync bound", () => {
  test("a gap that keeps outrunning every resync fails after five resyncs", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { headCap: 0, tailCap: 4 });
    const term = fake.term(id);
    fake.emit(id, "01234567");
    term.onGap = () => {
      term.text += "x".repeat(8);
    };
    const error = await handle.wait().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BunshinSessionError);
    expect(error).toMatchObject({ cause: { code: "replay_gap" } });
    expect(fake.count("wait_for_command")).toBe(6);
  });

  test("a gap with no offset past the cursor is not resumable", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const behind = machineError(
      "replay_gap",
      "lastSeq 0 is no longer retained; replay is available from 0",
    );
    const silent = machineError("replay_gap", "lastSeq 0 is no longer retained");
    fake.failNext("wait_for_command", behind);
    const first = await handle.wait().catch((caught: unknown) => caught);
    fake.failNext("wait_for_command", silent);
    const second = await handle.wait().catch((caught: unknown) => caught);

    expect([first, second].map((error) => error instanceof BunshinSessionError)).toEqual([
      true,
      true,
    ]);
    expect(fake.count("wait_for_command")).toBe(2);
  });
});
