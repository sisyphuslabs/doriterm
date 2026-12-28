import { describe, expect, test } from "bun:test";
import { localCore } from "./support/local-core.ts";

const started = async (command: string) => {
  const core = localCore();
  return { core, handle: await (await core.bunshin.machines.get("box")).spawn(command) };
};

describe("a final latest read is answered again, as bunshin's latest frame", () => {
  test("after the command exited, status() returns the same final status and reads nothing", async () => {
    const { core, handle } = await started("echo done");
    await handle.wait();
    const before = core.calls.length;

    const first = await handle.status();
    const second = await handle.status();

    expect([first.state, first.exitCode]).toEqual(["exited", 0]);
    expect(second).toEqual(first);
    expect(core.calls.slice(before)).toEqual([]);
  });

  test("status() answers all it had not read when output() saw the end", async () => {
    const { core, handle } = await started("echo one; read x; echo two");
    core.answerNext("terminal.read", { text: "one", complete: true, how: "history" });
    const stream = handle.output();
    await stream.next();
    await handle.write("\n");
    await Array.fromAsync(stream);
    const status = await handle.status();

    expect([status.state, status.output]).toEqual(["exited", "one\r\ntwo\r\n"]);
  });

  test("wait({ until }) answers from a final latest read without reading", async () => {
    const { core, handle } = await started("echo done");
    await handle.wait();
    const before = core.calls.length;

    const exited = await handle.wait({ until: ["exited"] });
    const running = await handle.wait({ until: ["running"] });

    expect([exited.matched, exited.reason, exited.status.state]).toEqual([
      true,
      "matched",
      "exited",
    ]);
    expect([running.matched, running.reason]).toEqual([false, "terminal"]);
    expect(core.calls.slice(before)).toEqual([]);
    // The latest read's own output: all of it when the command had ended by the first read,
    // else only what the last read added. Never empty, which is what a fresh read would give.
    expect(["done\r\n", "\r\n"]).toContain(exited.status.output);
    expect((await handle.status()).output).toBe("done\r\n");
  });

  test("after kill, status() and wait({ until }) answer bunshin's killed snapshot without reading", async () => {
    const { core, handle } = await started("echo one; echo two; sleep 60");
    core.answerNext("terminal.read", { text: "one\ntwo", complete: true, how: "history" });
    const seen = await handle.status();
    core.answerNext("terminal.read", { text: "one\ntwo\nlast", complete: true, how: "history" });
    await handle.kill();
    const before = core.calls.length;

    const first = await handle.status();
    const second = await handle.status();
    const waited = await handle.wait({ until: ["exited"] });

    expect(first.lifecycle).toEqual({ state: "killed", stdinOpen: false, outputClosed: true });
    expect([seen.output, first.output]).toEqual(["one\r\ntwo", "one\r\ntwo\r\nlast\r\n"]);
    expect(second).toEqual(first);
    expect(waited).toEqual({ status: first, matched: false, reason: "terminal" });
    expect(core.calls.slice(before)).toEqual([]);
  });

  test("a second kill changes nothing about what the first one answered", async () => {
    const { core, handle } = await started("echo hello; sleep 60");
    core.answerNext("terminal.read", { text: "hello\n", complete: true, how: "history" });
    await handle.kill();
    const first = await handle.status();

    await handle.kill();

    expect(first).toMatchObject({ state: "killed", output: "hello\r\n" });
    expect(first.totalBytes).toBeGreaterThan(0);
    expect(await handle.status()).toEqual(first);
  });

  test("what another reader took comes once in the killed status", async () => {
    const { core, handle } = await started("echo hello; sleep 60");
    core.answerNext("terminal.read", { text: "hello\n", complete: true, how: "history" });
    const { value } = await handle.output().next();
    core.answerNext("terminal.read", { text: "hello\n", complete: true, how: "history" });

    await handle.kill();

    expect([value, (await handle.status()).output]).toEqual(["hello", "hello\r\n"]);
  });
});
