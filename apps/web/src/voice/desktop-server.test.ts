import { describe, expect, test } from "bun:test";
import { desktop, Shell, until } from "./desktop-rig.ts";

const serverOnly = () => {
  const shell = new Shell();
  shell.reachOf = "server";
  return shell;
};

describe("a language this Mac recognizes on the device", () => {
  test("listens on this Mac at once: no question, nothing sent to Apple's servers", async () => {
    const shell = new Shell();
    const { dictation, answers } = desktop(shell);
    await dictation.start();
    expect(dictation.state.kind).toBe("listening");
    expect(shell.servers).toEqual([false]);
    expect(answers.allowed).toEqual([]);
  });

  test("a language that once used Apple's servers goes back on the device once macOS has it", async () => {
    const shell = new Shell();
    const { dictation } = desktop(shell, "ko-KR", { allowed: ["ko-KR"], sonioxPicks: 0 });
    await dictation.start();
    expect(dictation.state.kind).toBe("listening");
    expect(shell.servers).toEqual([false]);
  });
});

describe("a language macOS recognizes only on Apple's servers (Korean without its Dictation download)", () => {
  test("the first use asks, and nothing starts until the person answers", async () => {
    const shell = serverOnly();
    const { dictation } = desktop(shell);
    await dictation.start();
    expect(dictation.state).toEqual({ kind: "server-consent" });
    expect(shell.starts).toEqual([]);
  });

  test("Use Apple's servers starts there, and is remembered for that language only", async () => {
    const shell = serverOnly();
    const { dictation, answers, open } = desktop(shell);
    await dictation.start();
    dictation.useServer();
    expect(answers.allowed).toEqual(["ko-KR"]);
    await open();
    expect(dictation.state.kind).toBe("listening");
    expect(shell.servers).toEqual([true]);

    dictation.close();
    await dictation.start();
    expect(dictation.state.kind).toBe("listening");
    expect(shell.servers).toEqual([true, true]);

    const japanese = desktop(shell, "ja-JP", answers);
    await japanese.dictation.start();
    expect(japanese.dictation.state).toEqual({ kind: "server-consent" });
  });

  test("Choose Soniox switches the engine and listens there at once; nothing goes to Apple's servers", async () => {
    const shell = serverOnly();
    const { dictation, answers, soniox } = desktop(shell);
    await dictation.start();
    await dictation.chooseSoniox();
    expect(answers).toEqual({ allowed: [], sonioxPicks: 1 });
    expect(dictation.state.kind).toBe("listening");
    expect(soniox).toHaveLength(1);
    expect(soniox[0]?.started).toBe(true);
    expect(shell.starts).toEqual([]);
  });

  test("Cancel starts nothing and remembers nothing, so the next dictation asks again", async () => {
    const shell = serverOnly();
    const { dictation, answers } = desktop(shell);
    await dictation.start();
    dictation.cancel();
    expect(dictation.state).toEqual({ kind: "idle" });
    expect(answers.allowed).toEqual([]);
    expect(shell.starts).toEqual([]);
    await dictation.start();
    expect(dictation.state).toEqual({ kind: "server-consent" });
  });

  test("the question's answers do nothing outside the question", async () => {
    const shell = serverOnly();
    const { dictation, answers } = desktop(shell);
    dictation.useServer();
    await dictation.chooseSoniox();
    expect(answers).toEqual({ allowed: [], sonioxPicks: 0 });
    expect(shell.starts).toEqual([]);
  });
});

describe("macOS's own error is shown, never swallowed", () => {
  test("an unnamed error shows the service reason with the NSError domain and code", async () => {
    const shell = new Shell();
    const { dictation, open } = desktop(shell);
    await dictation.start();
    await open();
    const failed = until(dictation, (state) => state.kind === "error");
    shell.send({ session: 1, kind: "error", code: "service", detail: "kAFAssistantErrorDomain 1101" });
    shell.send({ session: 1, kind: "end" });
    expect(await failed).toEqual({ kind: "error", reason: "service", detail: "kAFAssistantErrorDomain 1101" });
  });

  test("Dictation turned off in macOS has its own reason", async () => {
    const shell = new Shell();
    const { dictation, open } = desktop(shell);
    await dictation.start();
    await open();
    const failed = until(dictation, (state) => state.kind === "error");
    shell.send({ session: 1, kind: "error", code: "dictation-mac", detail: "kLSRErrorDomain 201" });
    shell.send({ session: 1, kind: "end" });
    expect(await failed).toEqual({ kind: "error", reason: "dictation-mac", detail: "kLSRErrorDomain 201" });
  });
});
