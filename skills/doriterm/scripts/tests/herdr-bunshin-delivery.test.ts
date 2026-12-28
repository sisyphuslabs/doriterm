import { describe, expect, test } from "bun:test";
import { CommandHandleLostError } from "../src/bunshin/errors.ts";
import { localCore } from "./support/local-core.ts";

const screen = (text: string) => ({ text, complete: true, how: "history" });

const started = async (command: string) => {
  const core = localCore();
  return { core, handle: await (await core.bunshin.machines.get("box")).spawn(command) };
};

describe("one cursor hands out what the command printed, exactly once", () => {
  test("a running command's last line is handed out as the screen shows it", async () => {
    const { core, handle } = await started("echo ready; read x");
    core.answerNext("terminal.read", screen("ready"));

    const seen = await handle.status();
    await handle.kill();

    expect([seen.state, seen.output]).toEqual(["running", "ready"]);
  });

  test("text printed later continues the line, and the pieces join to the whole output", async () => {
    const { core, handle } = await started("printf abc; read x; echo def");
    core.answerNext("terminal.read", screen("abc"), () => core.printed("\nabc"));

    const stream = handle.output();
    const first = await stream.next();
    await handle.write("\n");
    const pieces = [String(first.value)];
    for await (const piece of stream) pieces.push(piece);

    expect([pieces[0], pieces.join("")]).toEqual(["abc", "abcdef\r\n"]);
  });

  test("a line rewritten in place is handed out as the byte stream carries it", async () => {
    const { core, handle } = await started("sleep 60");
    const run = String(core.sent[core.calls.indexOf("terminal.run")]?.["line"]);
    const mark = /'(--- herdr-bunshin [^']+ ---)'/.exec(run)?.[1] ?? "";
    for (const percent of ["10%", "20%", "30%"]) {
      core.answerNext("terminal.read", screen(`${mark}\ncompiling\n${percent}`));
    }

    const seen = [await handle.status(), await handle.status(), await handle.status()];
    await handle.kill();

    expect(seen.map((status) => status.output)).toEqual(["compiling\r\n10%", "\r20%", "\r30%"]);
    expect(mark).not.toBe("");
    expect(seen.map((status) => [status.totalBytes, status.truncated])).toEqual([
      [14, false],
      [18, false],
      [22, false],
    ]);
  });

  test("an open line erased to nothing is a rewrite to the empty line, not a settled line again", async () => {
    const { core, handle } = await started("sleep 60");
    const run = String(core.sent[core.calls.indexOf("terminal.run")]?.["line"]);
    const mark = /'(--- herdr-bunshin [^']+ ---)'/.exec(run)?.[1] ?? "";
    for (const shown of [
      "compiling\n10%",
      "compiling\n",
      "compiling\n",
      "compiling\nDone",
      "compiling\nDone",
    ]) {
      core.answerNext("terminal.read", screen(`${mark}\n${shown}`));
    }

    const seen = [];
    for (let read = 0; read < 5; read += 1) seen.push(await handle.status());
    await handle.kill();

    expect(seen.map((status) => [status.output, status.totalBytes])).toEqual([
      ["compiling\r\n10%", 14],
      ["\r", 15],
      ["", 15],
      ["Done", 19],
      ["", 19],
    ]);
  });

  test("an older read that lands last does not hand out its text again", async () => {
    const { core, handle } = await started("read x");
    const gate = Promise.withResolvers<void>();
    core.answerNext("terminal.read", screen("one\nmid"), () => gate.promise);
    core.answerNext("terminal.read", screen("one\nmid\ntwo\nend"));

    const first = handle.status();
    const second = handle.status();
    await Promise.race([second, new Promise<void>((turn) => setImmediate(turn))]);
    gate.resolve();
    const outputs = [(await first).output, (await second).output];
    await handle.kill();

    expect(outputs.join("")).toBe("one\r\nmid\r\ntwo\r\nend");
  });

  test("a cut history counts at least one omitted byte", async () => {
    const core = localCore([{ name: "box" }], { screen: { rows: 5, scrollback: 20 } });

    const exit = await (await (await core.bunshin.machines.get("box")).spawn("seq 1 60")).wait();

    expect([exit.truncated, exit.omittedBytes > 0, exit.output.endsWith("60\r\n")]).toEqual([
      true,
      true,
      true,
    ]);
  });

  test("a terminal removed while it is waited on is a lost handle", async () => {
    const { core, handle } = await started("sleep 60");
    core.failNext("terminal.wait", "not_found");

    const lost = await handle.wait().catch((error: unknown) => error);
    await handle.kill();

    expect(lost).toBeInstanceOf(CommandHandleLostError);
  });
});

describe("each call keeps bunshin's cursor", () => {
  const consumed = async () => {
    const { core, handle } = await started("echo one; echo two; read x");
    // The next read is a real one: before the command has printed, it would show less than this screen did.
    core.answerNext("terminal.read", screen("one\ntwo"), () => core.printed("one\ntwo\n"));
    const seen = await handle.status();
    return { handle, seen };
  };

  test("wait() returns the whole output, whatever status() already handed out", async () => {
    const { handle, seen } = await consumed();

    await handle.write("\n");
    const exit = await handle.wait();

    expect(seen.output).toBe("one\r\ntwo");
    expect([exit.output, exit.truncated, exit.omittedBytes]).toEqual(["one\r\ntwo\r\n", false, 0]);
  });

  test("output() streams the whole output from the start, on its own cursor", async () => {
    const { handle } = await consumed();
    await handle.write("\n");

    const pieces: string[] = [];
    for await (const piece of handle.output()) pieces.push(piece);

    expect(pieces.join("")).toBe("one\r\ntwo\r\n");
  });

  test("wait({ until }) starts where the latest read ended and returns its last read's output", async () => {
    const { handle } = await consumed();
    await handle.write("\n");

    const waited = await handle.wait({ until: ["exited"] });

    expect([waited.matched, waited.status.output]).toEqual([true, "\r\n"]);
  });
});
